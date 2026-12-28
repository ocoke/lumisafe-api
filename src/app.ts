import { Hono } from "hono";
import crypto from "node:crypto";
import { jwt } from "hono/jwt";
import type { JwtVariables } from "hono/jwt";
import { cors } from "hono/cors";

import {
  cert,
  getApps,
  initializeApp,
} from "firebase-admin/app";

import {
  FieldValue,
  getFirestore,
  Timestamp,
} from "firebase-admin/firestore";

import validateUUID from "./utils/validateUUID.js";
import { pushNotification } from "./utils/pushNotification.js";
import hashDeviceKey from "./utils/hashDeviceKey.js";
import { createToken } from "./utils/jwtToken.js";
import generateOTP from "./utils/generateOTP.js";

// ─── Firebase Initialization ──────────────────────────────────────────
if (getApps().length === 0) {
  const rawKey = process.env.FIREBASE_PRIVATE_KEY || "";
  const privateKey = rawKey.startsWith("-----BEGIN")
    ? rawKey.replace(/\\n/g, "\n")
    : atob(rawKey);

  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey,
    }),
    projectId: process.env.FIREBASE_PROJECT_ID,
    databaseURL: process.env.FIREBASE_DATABASE_URL,
  });
}

const db = getFirestore();
db.settings({ preferRest: true });

// ─── App Setup ──────────────────────────────────────────────────────────

type Variables = JwtVariables;

const app = new Hono<{ Variables: Variables }>();

// Enable CORS for all cross-origin requests
app.use("*", cors());

// ─── Middleware ──────────────────────────────────────────────────────────

const JWT_SECRET = process.env.JWT_SECRET;
const OTP_SECRET = process.env.OTP_SECRET;
if (!JWT_SECRET || !OTP_SECRET) {
  throw new Error("Missing JWT_SECRET or OTP_SECRET environment variable");
}

function safeEqual(a: string, b: string) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

const jwtMiddleware = jwt({
  secret: JWT_SECRET,
  alg: "HS256",
});

app.use("/auth/*", jwtMiddleware);

// ─── Routes ─────────────────────────────────────────────────────────────

app.get("/", (c) => {
  return c.json({
    code: 200,
    message: `Lumisafe v0 API. Access to it with a specific path or parameters.`,
    data: {},
  });
});

// ── POST /device ────────────────────────────────────────────────────────

app.post("/device", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const { name, type, otp } = body;
  console.log(name, type);
  if (!name || !type || !otp || typeof otp !== "string" || otp.includes("/")) {
    return c.json({ code: 400, message: "Missing parameters", data: {} });
  }

  // Check if OTP is valid
  const otpRef = db.collection("otp").doc(otp);
  const otpData = await otpRef.get();
  if (!otpData.exists) {
    return c.json({ code: 400, message: "Invalid OTP", data: {} });
  }
  const otpInfo = otpData.data();

  if (
    !otpInfo ||
    !otpInfo.deviceId ||
    !otpInfo.verified ||
    !otpInfo.userId ||
    !otpInfo.expired_at ||
    otpInfo.expired_at.toMillis() < Date.now()
  ) {
    return c.json({ code: 400, message: "Invalid or expired OTP", data: {} });
  }

  const deviceId = otpInfo.deviceId;
  const deviceRef = db.collection("devices");

  // Check if device already exists
  const deviceData = await deviceRef.doc(deviceId).get();
  if (deviceData.exists) {
    return c.json({ code: 400, message: "Device already exists", data: {} });
  }

  const deviceKey = crypto.randomBytes(16).toString("hex");
  const hashedDeviceKey = hashDeviceKey(deviceKey);
  await deviceRef.doc(deviceId).set({
    name,
    deviceId,
    type,
    deviceKey: hashedDeviceKey,
    created_at: FieldValue.serverTimestamp(),
    userId: otpInfo.userId,
  });

  // Delete OTP
  await otpRef.delete();

  // Add device to user
  const userRef = db.collection("users").doc(otpInfo.userId);
  await userRef.update({
    devices: FieldValue.arrayUnion(deviceId),
  });

  return c.json({
    code: 200,
    message: "Device added",
    data: {
      deviceId,
      deviceKey,
      token: await createToken(
        { deviceId, deviceKey: hashedDeviceKey },
        60 * 60,
        process.env.JWT_SECRET || ""
      ),
    },
  });
});

// ── GET /device/otp ─────────────────────────────────────────────────────

app.get("/device/otp", async (c) => {
  const { auth, timestamp, deviceId } = c.req.query();
  const ts = Number(timestamp);
  const nowSec = Math.floor(Date.now() / 1000);

  if (
    !auth ||
    !timestamp ||
    !Number.isFinite(ts) ||
    Math.abs(nowSec - ts) > 300 ||
    !validateUUID(deviceId)
  ) {
    return c.json({ code: 400, message: "Invalid request", data: {} });
  }

  const _auth = crypto
    .createHash("sha256")
    .update(OTP_SECRET + String(ts + 300) + deviceId)
    .digest("hex");

  if (
    !safeEqual(auth, _auth) ||
    c.req.header("User-Agent") !== process.env.OTP_USER_AGENT
  ) {
    return c.json({ code: 400, message: "Invalid request", data: {} });
  }

  const otp = generateOTP();
  const otpRef = db.collection("otp");
  const snapshot = await otpRef
    .where("deviceId", "==", deviceId)
    .where("expired_at", ">=", Timestamp.fromMillis(Date.now()))
    .get();
  if (!snapshot.empty) {
    return c.json({
      code: 200,
      message: "OTP already generated",
      data: {
        otp: snapshot.docs[0].id,
        deviceId,
        auth: _auth,
      },
    });
  }
  await otpRef.doc(otp).set({
    created_at: FieldValue.serverTimestamp(),
    deviceId: deviceId,
    verified: false,
    expired_at: Timestamp.fromMillis(Date.now() + 600 * 1000),
    userId: null,
  });

  return c.json({
    code: 200,
    message: "OTP generated",
    data: {
      otp,
      deviceId,
      auth: _auth,
    },
  });
});

// ── GET /token ──────────────────────────────────────────────────────────

app.get("/token", async (c) => {
  const { deviceId, deviceKey } = c.req.query();
  if (!deviceId || !deviceKey || !validateUUID(deviceId)) {
    return c.json({ code: 400, message: "Missing parameters", data: {} });
  }

  const deviceSnap = await db.collection("devices").doc(deviceId).get();
  const deviceInfo = deviceSnap.data();
  const hashedInput = hashDeviceKey(deviceKey);

  if (
    !deviceSnap.exists ||
    !deviceInfo?.deviceKey ||
    !safeEqual(hashedInput, deviceInfo.deviceKey)
  ) {
    return c.json({ code: 401, message: "Invalid credentials", data: {} });
  }

  const token = await createToken(
    { deviceId, deviceKey: hashedInput },
    60 * 60,
    JWT_SECRET
  );
  return c.json({ code: 200, message: "Token created", data: { token } });
});

// ── GET /auth/token ─────────────────────────────────────────────────────

app.get("/auth/token", async (c) => {
  const payload = c.get("jwtPayload");
  if (!payload?.deviceId || !payload?.deviceKey) {
    return c.json({ code: 400, message: "Invalid token", data: {} });
  }

  const deviceSnap = await db.collection("devices").doc(payload.deviceId).get();
  const deviceInfo = deviceSnap.data();
  if (
    !deviceSnap.exists ||
    !deviceInfo?.deviceKey ||
    !safeEqual(payload.deviceKey, deviceInfo.deviceKey)
  ) {
    return c.json({ code: 401, message: "Invalid token", data: {} });
  }

  const token = await createToken(
    { deviceId: payload.deviceId, deviceKey: payload.deviceKey },
    60 * 60,
    JWT_SECRET
  );
  return c.json({ code: 200, message: "Token created", data: { token } });
});

// ── POST /auth/on ───────────────────────────────────────────────────────

app.post("/auth/on", async (c) => {
  const payload = c.get("jwtPayload");
  if (!payload || !payload.deviceId) {
    return c.json({ code: 401, message: "Invalid token", data: {} });
  }
  const deviceId = payload.deviceId;
  const body = await c.req.json().catch(() => ({}));
  const { pingInterval } = body;
  if (!deviceId) {
    return c.json({ code: 400, message: "Missing parameters", data: {} });
  }

  const deviceRef = db.collection("devices").doc(deviceId);
  const deviceSnapshot = await deviceRef.get();
  if (!deviceSnapshot.exists) {
    return c.json({ code: 404, message: "Device not found", data: {} });
  }

  await deviceRef.update({
    lastSysStart: FieldValue.serverTimestamp(),
    lastPing: FieldValue.serverTimestamp(),
    lastPingInterval: Number(pingInterval) || 60,
  });

  return c.json({ code: 200, message: "Device uptime updated", data: {} });
});

// ── GET /auth/ping ──────────────────────────────────────────────────────

app.get("/auth/ping", async (c) => {
  const payload = c.get("jwtPayload");
  if (!payload || !payload.deviceId) {
    return c.json({ code: 400, message: "Invalid token", data: {} });
  }
  const deviceId = payload.deviceId;

  const deviceRef = db.collection("devices").doc(deviceId);
  const deviceSnapshot = await deviceRef.get();
  if (!deviceSnapshot.exists) {
    return c.json({ code: 404, message: "Device not found", data: {} });
  }

  await deviceRef.update({
    lastPing: FieldValue.serverTimestamp(),
  });
  return c.json({ code: 200, message: "Ping received", data: {} });
});

// ── POST /auth/push/all ─────────────────────────────────────────────────

app.post("/auth/push/all", async (c) => {
  const payload = c.get("jwtPayload");
  if (!payload || !payload.deviceId) {
    return c.json({ code: 401, message: "Invalid token", data: {} });
  }
  const deviceId = payload.deviceId;
  const bodyJson = await c.req.json().catch(() => ({}));
  const { timestamp, confidence } = bodyJson;
  if (timestamp == null || confidence == null) {
    return c.json({ code: 400, message: "Missing parameters", data: {} });
  }

  // get device info
  const deviceRef = db.collection("devices").doc(deviceId);
  const deviceSnapshot = await deviceRef.get();
  if (!deviceSnapshot.exists) {
    return c.json({ code: 404, message: "Device not found", data: {} });
  }
  const deviceInfo = deviceSnapshot.data();
  if (!deviceInfo || !deviceInfo.userId) {
    return c.json({
      code: 404,
      message: "Device not associated with a user",
      data: {},
    });
  }

  const body = `A fall incident was detected by ${deviceInfo.name}${
    deviceInfo.location ? " at " + deviceInfo.location : " "
  } with a confidence of ${confidence}% at ${new Date(
    Number(timestamp * 1000)
  ).toLocaleString("en-US", {
    timeZone: deviceInfo.timezone || "UTC",
  })}. Please check on the individual immediately.`;
  const title = `Fall Detected by ${deviceInfo.name}`;

  // get user info
  const subscribed = deviceInfo.subscribed || [deviceInfo.userId];

  // for each user get their fcm tokens
  const fcmTokens: string[] = [];
  for (const userId of subscribed) {
    const userRef = db.collection("users").doc(userId);
    const userSnapshot = await userRef.get();
    if (!userSnapshot.exists) {
      continue;
    }
    const userInfo = userSnapshot.data();
    if (!userInfo || !userInfo.fcmTokens || userInfo.fcmTokens.length === 0) {
      continue;
    }
    fcmTokens.push(...userInfo.fcmTokens);

    await userRef.collection("activities").add({
      type: "alert",
      title,
      body,
      timestamp: FieldValue.serverTimestamp(),
      read: false,
      tagged: deviceId,
      priority: 2,
    });
  }

  const response = await pushNotification(body, title, fcmTokens);

  return c.json({
    code: 200,
    message: "Push notification sent",
    data: response,
  });
});

// ── POST /auth/settings ─────────────────────────────────────────────────

app.post("/auth/settings", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const { settings } = body;
  const payload = c.get("jwtPayload");
  if (!payload || !payload.deviceId) {
    return c.json({ code: 400, message: "Invalid token", data: {} });
  }
  const deviceId = payload.deviceId;

  if (!settings || typeof settings !== "object") {
    return c.json({ code: 400, message: "Invalid settings", data: {} });
  }
  const deviceRef = db.collection("devices").doc(deviceId);
  const deviceSnapshot = await deviceRef.get();
  if (!deviceSnapshot.exists) {
    return c.json({ code: 404, message: "Device not found", data: {} });
  }

  await deviceRef.update({
    settings,
  });
  return c.json({ code: 200, message: "Settings updated", data: {} });
});

// ── GET /auth/settings ──────────────────────────────────────────────────

app.get("/auth/settings", async (c) => {
  const payload = c.get("jwtPayload");
  if (!payload || !payload.deviceId) {
    return c.json({ code: 400, message: "Invalid token", data: {} });
  }
  const deviceId = payload.deviceId;

  const deviceRef = db.collection("devices").doc(deviceId);
  const deviceSnapshot = await deviceRef.get();
  if (!deviceSnapshot.exists) {
    return c.json({ code: 404, message: "Device not found", data: {} });
  }
  const deviceInfo = deviceSnapshot.data();
  return c.json({
    code: 200,
    message: "Settings retrieved",
    data: deviceInfo?.settings || {},
  });
});

// ─── Export ─────────────────────────────────────────────────────────────
export default app;
