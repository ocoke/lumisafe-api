import { Hono } from "hono";
import { getConnInfo } from "hono/deno"
import crypto from "node:crypto";
import "@std/dotenv/load";
import { jwt } from 'hono/jwt'
import type { JwtVariables } from 'hono/jwt'
import { rateLimiter } from "npm:hono-rate-limiter";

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
    privateKey: Deno.env.get("FIREBASE_PRIVATE_KEY"),
  }),
  projectId: Deno.env.get("FIREBASE_PROJECT_ID"),
  databaseURL: Deno.env.get("FIREBASE_DATABASE_URL"),
});
const db = getFirestore(firebaseApp);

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
    secret: Deno.env.get("JWT_SECRET"),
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

  if (!otpInfo || !otpInfo.deviceId) {
    return c.json({ code: 400, message: "Invalid OTP", data: {} });
  }



  const deviceId = otpInfo.deviceId;
  const deviceRef = db.collection("devices").doc(deviceId);
  const deviceKey = crypto.randomBytes(16).toString("hex");
  const hashedDeviceKey = hashDeviceKey(deviceKey);
  await deviceRef.set({
    name,
    deviceId,
    type,
    deviceKey: hashedDeviceKey,
    created_at: FieldValue.serverTimestamp(),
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
  
  return c.text(generateOTP());
})

Deno.serve(app.fetch);
