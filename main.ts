import { Hono } from "hono";
import { getConnInfo } from "hono/deno"
import crypto from "node:crypto";
import "@std/dotenv/load";
import { jwt } from 'hono/jwt'
import type { JwtVariables } from 'hono/jwt'
import { rateLimiter } from "npm:hono-rate-limiter";
import validateUUID from "./src/utils/validateUUID.ts";
import { pushNotification } from "./src/utils/pushNotification.ts";


// Firebase Import
import {
  applicationDefault,
  cert,
  initializeApp,
} from "npm:firebase-admin/app";
import {
  FieldValue,
  Filter,
  getFirestore,
  Timestamp,
} from "npm:firebase-admin/firestore";

import hashDeviceKey from "./src/utils/hashDeviceKey.ts";
import { createToken, decodeToken, verifyToken } from "./src/utils/jwtToken.ts";
import generateOTP from "./src/utils/generateOTP.ts";

type Variables = JwtVariables



const app = new Hono<{ Variables: Variables }>();
const firebaseApp = initializeApp({
  credential: cert({
    projectId: Deno.env.get("FIREBASE_PROJECT_ID"),
    clientEmail: Deno.env.get("FIREBASE_CLIENT_EMAIL"),
    privateKey: atob(Deno.env.get("FIREBASE_PRIVATE_KEY") || ""),
  }),
  projectId: Deno.env.get("FIREBASE_PROJECT_ID"),
  databaseURL: Deno.env.get("FIREBASE_DATABASE_URL"),
});
const db = getFirestore(firebaseApp);

db.settings({
  preferRest: true,
});

// const limiter = rateLimiter({
//   windowMs: 15 * 60 * 1000, // 15 minutes
//   limit: 5, // Limit each IP to 100 requests per `window` (here, per 15 minutes).
//   standardHeaders: "draft-6", // draft-6: `RateLimit-*` headers; draft-7: combined `RateLimit` header
//   keyGenerator: (c) => {
//     const info = getConnInfo(c)
//     return btoa(info.remote.address || '0.0.0.0')
//   }, // Method to generate custom identifiers for clients.
//   // store: ... , // Redis, MemoryStore, etc. See below.
// });
// app.use('/device/otp', limiter)


app.use('/auth/*', (c, next) => {
  const jwtMiddleware = jwt({
    secret: Deno.env.get("JWT_SECRET") || "",
  })
  return jwtMiddleware(c, next)
})

app.get("/", (c) => {
  return c.json({
    code: 200,
    message:
      `Lumisafe v0 API. Access to it with a specific path or parameters.`,
    data: {},
  });
});

// Devices API

/**
 * Add a new device
 * POST /device
 */

app.post("/device", async (c) => {
  const { name, type, otp } = await c.req.json();
  console.log(name, type);
  if (!name || !type || !otp) {
    return c.json({ code: 400, message: "Missing parameters", data: {} });
  }
  
  // Check if OTP is valid
  const otpRef = db.collection("otp").doc(otp);
  const otpData = await otpRef.get();
  if (!otpData.exists) {
    return c.json({ code: 400, message: "Invalid OTP", data: {} });
  }
  const otpInfo = otpData.data();

  if (!otpInfo || !otpInfo.deviceId || !otpInfo.verified || !otpInfo.userId) {
    return c.json({ code: 400, message: "Invalid OTP", data: {} });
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
      token: await createToken({ deviceId, deviceKey: hashedDeviceKey, }, 60 * 60),
    },
  });
});

app.get('/device/otp', async (c) => {
  const { auth, timestamp, deviceId } = c.req.query()

  const _auth = crypto.createHash('sha256').update(
    (Deno.env.get("OTP_SECRET") || '') + String(Number(timestamp) + 300) + deviceId ).digest('hex')
  if (auth !== _auth || !timestamp || c.req.header('User-Agent') != Deno.env.get("OTP_USER_AGENT") || !validateUUID(deviceId)) {
    return c.json({ code: 400, message: "Invalid request", data: {} });
  }

  const otp = generateOTP();
  const otpRef = db.collection("otp");
  const snapshot = await otpRef.where('deviceId', '==', deviceId,).where("expired_at", ">=", Timestamp.fromMillis(Date.now())).get();
  if (!snapshot.empty) {
    return c.json({ code: 200, message: "OTP already generated", data: {
      otp: snapshot.docs[0].id,
      deviceId,
      auth: _auth,
    } });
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
})


app.get("/token", async (c) => {
  const { deviceId, deviceKey } = c.req.query()
  if (!deviceId || !deviceKey) {
    return c.json({ code: 400, message: "Missing parameters", data: {} });
  }
  const token = await createToken({ deviceId, deviceKey: deviceKey, }, 60 * 60);
  return c.json({ code: 200, message: "Token created", data: { token } });
})

app.get("/auth/token", async (c) => {
  const payload = c.get('jwtPayload')
  if (!payload) {
    return c.json({ code: 400, message: "Invalid token", data: {} });
  }
  const token = await createToken(payload, 60 * 60);
  return c.json({ code: 200, message: "Token created", data: { token } });
})

// update system uptime
app.post("/auth/on", async (c) => {
  const { deviceId, pingInterval } = await c.req.json();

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

app.get("/auth/ping", async (c) => {
  // get deviceId from token
  const payload = c.get('jwtPayload')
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

app.post("/auth/push/all", async (c) => {
  const { deviceId, timestamp, confidence } = await c.req.json();
  if (!deviceId || !timestamp || !confidence) {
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
    return c.json({ code: 404, message: "Device not associated with a user", data: {} });
  }

  const body = `A fall incident was detected by ${deviceInfo.name}${deviceInfo.location ? " at " + deviceInfo.location : " "} with a confidence of ${confidence}% at ${new Date(Number(timestamp * 1000)).toLocaleString("en-US", {
    timeZone: deviceInfo.timezone || 'UTC',
  })}. Please check on the individual immediately.`;
  const title = `Fall Detected by ${deviceInfo.name}`;

  // get user info
  const subscribed = deviceInfo.subscribed || [ deviceInfo.userId ];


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

    userRef.collection("activities").add({
      type: 'alert',
      title,
      body,
      timestamp: FieldValue.serverTimestamp(),
      read: false,
      tagged: deviceId,
      priority: 2,
    })
  }


  
  const response = await pushNotification(body, title, fcmTokens);



  return c.json({ code: 200, message: "Push notification sent", data: response });
});

// app.post("/push_latency_test", async (c) => {
//   const { deviceId, timestamp, confidence } = await c.req.json();
//   if (!deviceId || !timestamp || !confidence) {
//     return c.json({ code: 400, message: "Missing parameters", data: {} });
//   }

  
//   // get device info
//   const deviceRef = db.collection("devices").doc(deviceId);
//   const deviceSnapshot = await deviceRef.get();
//   if (!deviceSnapshot.exists) {
//     return c.json({ code: 404, message: "Device not found", data: {} });
//   }
//   const deviceInfo = deviceSnapshot.data();
//   if (!deviceInfo || !deviceInfo.userId) {
//     return c.json({ code: 404, message: "Device not associated with a user", data: {} });
//   }

//   const body = `A fall incident was detected by ${deviceInfo.name}${deviceInfo.location ? " at " + deviceInfo.location : " "} with a confidence of ${confidence}% at ${new Date(Number(timestamp * 1000)).toLocaleString("en-US", {
//     timeZone: deviceInfo.timezone || 'UTC',
//   })}. Please check on the individual immediately.`;
//   const title = `Notification Latency Test`;

//   // get user info
//   const subscribed = deviceInfo.subscribed || [ deviceInfo.userId ];


//   // for each user get their fcm tokens
//   const fcmTokens: string[] = [];
//   for (const userId of subscribed) {
//     const userRef = db.collection("users").doc(userId);
//     const userSnapshot = await userRef.get();
//     if (!userSnapshot.exists) {
//       continue;
//     }
//     const userInfo = userSnapshot.data();
//     if (!userInfo || !userInfo.fcmTokens || userInfo.fcmTokens.length === 0) {
//       continue;
//     }
//     fcmTokens.push(...userInfo.fcmTokens);

//     // userRef.collection("activities").add({
//     //   type: 'alert',
//     //   title,
//     //   body,
//     //   timestamp: FieldValue.serverTimestamp(),
//     //   read: false,
//     //   tagged: deviceId,
//     //   priority: 2,
//     // })
//   }


  
//   const response = await pushNotification(body, title, fcmTokens);



//   return c.json({ code: 200, message: "Push notification sent", data: response });
// });


// update cloud settings
app.post("/auth/settings", async (c) => {
  const { settings } = await c.req.json();
  const payload = c.get('jwtPayload')
  if (!payload || !payload.deviceId) {
    return c.json({ code: 400, message: "Invalid token", data: {} });
  }
  const deviceId = payload.deviceId;
  
  if (!settings || typeof settings !== 'object') {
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

app.get("/auth/settings", async (c) => {
  const payload = c.get('jwtPayload')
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
  return c.json({ code: 200, message: "Settings retrieved", data: deviceInfo?.settings || {} });
});

/**
 * Pushing Notifications
 */

// app.post("/auth")
Deno.serve(app.fetch);


// CRON Job to clean expired OTPs every day

// Deno.cron("Log a message", "0 0 * * *", () => {
//   console.log("Cleaning expired OTPs");
//   const otpRef = db.collection("otp");
//   const snapshot = otpRef.where("expired_at", "<", Timestamp.fromMillis(Date.now())).get();
//   snapshot.then((querySnapshot) => {
//     querySnapshot.forEach((doc) => {
//       doc.ref.delete();
//     });
//   });
// });