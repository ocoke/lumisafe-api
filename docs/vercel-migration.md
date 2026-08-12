# Lumisafe API — Deno Deploy → Vercel (Node.js Runtime) Migration Guide

> **Scope**: Migrate the entire Lumisafe Device API from Deno Deploy to Vercel Serverless Functions (Node.js runtime) while preserving all API routes, request/response shapes, and business logic.
>
> **Why Vercel Node.js?** The `firebase-admin` SDK is built for Node.js. Running on a full Node.js runtime guarantees complete compatibility — no polyfills, no compatibility flags, no edge-runtime surprises.

---

## Table of Contents

1. [Architecture Overview](#1-architecture-overview)
2. [Design Decisions](#2-design-decisions)
3. [Inventory of Deno-Specific APIs](#3-inventory-of-deno-specific-apis)
4. [New Project Structure](#4-new-project-structure)
5. [File-by-File Migration](#5-file-by-file-migration)
   - 5.1 [`package.json` (NEW)](#51-packagejson-new)
   - 5.2 [`tsconfig.json` (NEW)](#52-tsconfigjson-new)
   - 5.3 [`vercel.json` (NEW)](#53-verceljson-new)
   - 5.4 [`api/[[...route]].ts` (NEW — catch-all entry point)](#54-apiroutets-new)
   - 5.5 [`src/app.ts` (NEW — Hono app, replaces `main.ts`)](#55-srcappts-new)
   - 5.6 [`src/utils/jwtToken.ts` (MODIFIED)](#56-srcutilsjwttokents-modified)
   - 5.7 [`src/utils/hashDeviceKey.ts` (UNCHANGED)](#57-srcutilshashdevicekeyts-unchanged)
   - 5.8 [`src/utils/generateOTP.ts` (UNCHANGED)](#58-srcutilsgenerateopts-unchanged)
   - 5.9 [`src/utils/validateUUID.ts` (UNCHANGED)](#59-srcutilsvalidateuuidts-unchanged)
   - 5.10 [`src/utils/pushNotification.ts` (MODIFIED)](#510-srcutilspushnotificationts-modified)
   - 5.11 [`.gitignore` (MODIFIED)](#511-gitignore-modified)
6. [Environment Variables](#6-environment-variables)
7. [JWT Migration: `djwt` → `hono/jwt`](#7-jwt-migration-djwt--honojwt)
8. [CI/CD: Vercel Git Integration](#8-cicd-vercel-git-integration)
9. [Local Development](#9-local-development)
10. [Testing & Verification Checklist](#10-testing--verification-checklist)
11. [Rollback Plan](#11-rollback-plan)
12. [Files to Delete](#12-files-to-delete)

---

## 1. Architecture Overview

```
┌─────────────────────────────────────────────────────────┐
│                    BEFORE (Deno Deploy)                  │
│                                                         │
│  deno.json          ─ import map + tasks                │
│  main.ts            ─ Hono app + Deno.serve()           │
│  src/utils/*.ts     ─ uses Deno.env, djwt, node:crypto  │
│  .github/workflows/ ─ denoland/deployctl                │
└─────────────────────────────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────┐
│            AFTER (Vercel Node.js Serverless)             │
│                                                         │
│  package.json       ─ npm deps + scripts                │
│  tsconfig.json      ─ TypeScript config                 │
│  vercel.json        ─ region + rewrites                 │
│  api/[[...route]].ts─ Vercel catch-all → Hono           │
│  src/app.ts         ─ Hono app (all routes)             │
│  src/utils/*.ts     ─ uses process.env, hono/jwt,       │
│                       node:crypto (unchanged)           │
│  (no workflow file) ─ Vercel Git integration             │
└─────────────────────────────────────────────────────────┘
```

### How the catch-all pattern works

```
                     Vercel receives request
                              │
                              ▼
               api/[[...route]].ts (catch-all)
                  │
                  │  import app from "../src/app"
                  │  export default handle(app)
                  │
                  ▼
              src/app.ts (Hono router)
              ├── GET  /
              ├── POST /device
              ├── GET  /device/otp
              ├── GET  /token
              ├── GET  /auth/token     ← JWT middleware
              ├── POST /auth/on        ← JWT middleware
              ├── GET  /auth/ping      ← JWT middleware
              ├── POST /auth/push/all  ← JWT middleware
              ├── POST /auth/settings  ← JWT middleware
              └── GET  /auth/settings  ← JWT middleware
```

All requests are funneled through one Vercel Serverless Function, which delegates to Hono's internal router. Every route path is identical to the Deno Deploy version.

### Key differences at a glance

| Concern | Deno Deploy | Vercel (Node.js) |
|---|---|---|
| Runtime | Deno (V8 + Deno APIs) | Node.js 20.x |
| Entry point | `Deno.serve(app.fetch)` | `handle(app)` via `@hono/node-server/vercel` |
| Env vars | `Deno.env.get("X")` | `process.env.X` |
| Package manager | `deno.json` import map | `package.json` + npm |
| JWT library | `djwt` (Deno URL import) | `hono/jwt` (`sign`/`verify`/`decode`) |
| Crypto | `node:crypto` | `node:crypto` **(no change)** |
| Firebase Admin | `npm:firebase-admin/*` | `firebase-admin/*` (native npm) |
| Deployment | `denoland/deployctl` GitHub Action | Vercel Git integration (auto-deploy) |
| Secrets | Deno Deploy dashboard | Vercel dashboard → Environment Variables |

---

## 2. Design Decisions

These decisions were resolved during the planning interview:

| Decision | Choice | Rationale |
|---|---|---|
| Deployment architecture | Single catch-all Serverless Function | Minimal code changes; preserves Hono routing and middleware |
| CI/CD | Vercel Git integration | Simpler than GitHub Actions; preview deploys on PRs for free |
| Package manager | npm | Standard, no additional tooling |
| Cron jobs | Skip for now | The OTP cleanup cron was commented out; can add later via Vercel Cron Jobs |
| Region | `iad1` (US East) | Closest to most Firebase/GCP US regions |
| JWT library | `hono/jwt` | Already used for middleware; unifies token creation too |
| Crypto | Keep `node:crypto` | Native to Node.js runtime; zero changes needed |

---

## 3. Inventory of Deno-Specific APIs

Every Deno-specific API usage in the codebase, and what replaces it:

| File | Line(s) | Deno API | Replacement |
|---|---|---|---|
| `main.ts` | 1 | `import { Hono } from "hono"` | Same (Hono works on Node.js) |
| `main.ts` | 2 | `import { getConnInfo } from "hono/deno"` | **Remove** (used only in commented-out rate limiter) |
| `main.ts` | 3 | `import crypto from "node:crypto"` | **Same** (`node:crypto` works natively on Node.js) |
| `main.ts` | 4 | `import "@std/dotenv/load"` | **Remove** (Vercel injects env at runtime; use `dotenv` for local dev) |
| `main.ts` | 7 | `import { rateLimiter } from "npm:hono-rate-limiter"` | Change to `"hono-rate-limiter"` (drop `npm:` prefix; currently commented out) |
| `main.ts` | 13–23 | `import ... from "npm:firebase-admin/*"` | Change to `"firebase-admin/*"` (drop `npm:` prefix) |
| `main.ts` | 36–41 | `Deno.env.get("FIREBASE_*")` | `process.env.FIREBASE_*` |
| `main.ts` | 64 | `Deno.env.get("JWT_SECRET")` | `process.env.JWT_SECRET` |
| `main.ts` | 149 | `Deno.env.get("OTP_SECRET")` | `process.env.OTP_SECRET` |
| `main.ts` | 150 | `Deno.env.get("OTP_USER_AGENT")` | `process.env.OTP_USER_AGENT` |
| `main.ts` | 415 | `Deno.serve(app.fetch)` | **Remove** (replaced by `handle(app)` in catch-all) |
| `src/utils/jwtToken.ts` | 1–8 | `import ... from "https://deno.land/x/djwt@v2.4/mod.ts"` | `import { sign, verify, decode } from "hono/jwt"` |
| `src/utils/jwtToken.ts` | 9 | `import "@std/dotenv/load"` | **Remove** |
| `src/utils/jwtToken.ts` | 12 | `Deno.env.get("JWT_SECRET")` | Passed as function parameter |
| `src/utils/jwtToken.ts` | 13–19 | Top-level `await crypto.subtle.importKey(...)` | **Remove** (`hono/jwt` uses raw string secrets) |
| `src/utils/pushNotification.ts` | 4 | `import ... from "npm:firebase-admin/messaging"` | Change to `"firebase-admin/messaging"` |
| `src/utils/hashDeviceKey.ts` | 1 | `import crypto from "node:crypto"` | **Same** (works on Node.js) |

### APIs that need NO changes

- `node:crypto` — native Node.js module, works identically
- `src/utils/generateOTP.ts` — pure JavaScript, no Deno APIs
- `src/utils/validateUUID.ts` — pure JavaScript, no Deno APIs
- `src/utils/hashDeviceKey.ts` — uses `node:crypto`, works on Node.js

---

## 4. New Project Structure

```
lumisafe-api/
├── api/
│   └── [[...route]].ts         # NEW — Vercel catch-all serverless function
├── src/
│   ├── app.ts                  # NEW (extracted from main.ts, Hono app)
│   └── utils/
│       ├── generateOTP.ts      # UNCHANGED
│       ├── hashDeviceKey.ts    # UNCHANGED
│       ├── jwtToken.ts         # MODIFIED (djwt → hono/jwt)
│       ├── pushNotification.ts # MODIFIED (import path only)
│       └── validateUUID.ts     # UNCHANGED
├── package.json                # NEW
├── tsconfig.json               # NEW
├── vercel.json                 # NEW
├── .gitignore                  # MODIFIED (add .vercel/, node_modules/)
├── README.md                   # Keep (update run command)
└── docs/
    └── vercel-migration.md     # THIS FILE
```

---

## 5. File-by-File Migration

### 5.1 `package.json` [NEW]

```json
{
  "name": "lumisafe-api",
  "version": "1.0.0",
  "private": true,
  "engines": {
    "node": ">=20.0.0"
  },
  "scripts": {
    "dev": "vercel dev",
    "build": "vercel build"
  },
  "dependencies": {
    "hono": "^4.6.5",
    "@hono/node-server": "^1.13.0",
    "firebase-admin": "^13.0.0"
  },
  "devDependencies": {
    "@types/node": "^20.0.0",
    "typescript": "^5.7.0",
    "vercel": "^39.0.0"
  }
}
```

**Notes:**
- `@hono/node-server` provides the `handle()` adapter for Vercel's Node.js runtime
- `firebase-admin` is the standard npm package (no `npm:` specifier needed)
- `hono-rate-limiter` is omitted (commented out in current code); add later if needed
- `vercel` is a devDependency for local development via `vercel dev`

### 5.2 `tsconfig.json` [NEW]

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ES2022",
    "moduleResolution": "bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "jsx": "react-jsx",
    "jsxImportSource": "hono/jsx",
    "lib": ["ES2022"],
    "outDir": "./dist",
    "rootDir": "."
  },
  "include": ["api/**/*.ts", "src/**/*.ts"],
  "exclude": ["node_modules", "dist", ".vercel"]
}
```

### 5.3 `vercel.json` [NEW]

```json
{
  "regions": ["iad1"],
  "rewrites": [
    { "source": "/(.*)", "destination": "/api" }
  ]
}
```

**What this does:**
- `regions`: Deploys the function to US East (Washington D.C.) for low latency to Firebase/GCP
- `rewrites`: Sends **all** requests to the catch-all serverless function at `/api/[[...route]].ts`. This means `GET /device/otp` → `/api` → Hono handles routing internally. The original URL paths are preserved because Hono sees the full request URL.

### 5.4 `api/[[...route]].ts` [NEW]

This is the Vercel Serverless Function entry point. It's intentionally minimal.

```typescript
import { handle } from "@hono/node-server/vercel";
import app from "../src/app";

export default handle(app);
```

**That's it.** Three lines. The `handle()` function adapts Hono's `fetch`-based API to Vercel's Node.js `(req, res)` handler format.

The `[[...route]]` filename is Vercel's catch-all syntax — it matches any URL path and passes it through to Hono.

### 5.5 `src/app.ts` [NEW — replaces `main.ts`]

This is the full Hono application. Every change from the original `main.ts` is annotated with comments.

```typescript
import { Hono } from "hono";
import crypto from "node:crypto";
// KEPT: node:crypto works natively on Node.js — no change needed

import { jwt } from "hono/jwt";
import type { JwtVariables } from "hono/jwt";

// REMOVED: import { getConnInfo } from "hono/deno"     — Deno-specific, only used in commented-out code
// REMOVED: import "@std/dotenv/load"                    — Vercel injects env vars at runtime
// REMOVED: import { rateLimiter } from "npm:..."        — commented-out code

import {
  cert,
  getApps,
  initializeApp,
} from "firebase-admin/app";
// CHANGED: "npm:firebase-admin/app" → "firebase-admin/app"
// ADDED: getApps — used to prevent re-initialization across invocations

import {
  FieldValue,
  getFirestore,
  Timestamp,
} from "firebase-admin/firestore";
// CHANGED: "npm:firebase-admin/firestore" → "firebase-admin/firestore"

import validateUUID from "./utils/validateUUID";
import { pushNotification } from "./utils/pushNotification";
import hashDeviceKey from "./utils/hashDeviceKey";
import { createToken } from "./utils/jwtToken";
import generateOTP from "./utils/generateOTP";
// CHANGED: removed ".ts" extension from all local imports

// ─── Firebase Initialization ──────────────────────────────────────────
// On Vercel, a serverless function's module scope persists across
// warm invocations within the same instance. We guard against
// double-initialization with getApps().length.

if (getApps().length === 0) {
  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: atob(process.env.FIREBASE_PRIVATE_KEY || ""),
      // CHANGED: Deno.env.get("X") → process.env.X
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

// ─── Middleware ──────────────────────────────────────────────────────────

app.use("/auth/*", (c, next) => {
  const jwtMiddleware = jwt({
    secret: process.env.JWT_SECRET || "",
    // CHANGED: Deno.env.get("JWT_SECRET") → process.env.JWT_SECRET
  });
  return jwtMiddleware(c, next);
});

// ─── Routes ─────────────────────────────────────────────────────────────
// ALL route paths, HTTP methods, request/response shapes are IDENTICAL
// to the original Deno Deploy version.

app.get("/", (c) => {
  return c.json({
    code: 200,
    message: `Lumisafe v0 API. Access to it with a specific path or parameters.`,
    data: {},
  });
});

// ── POST /device ────────────────────────────────────────────────────────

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
  // KEPT: node:crypto works on Node.js — identical to original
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
        // CHANGED: JWT_SECRET is now passed as a parameter
      ),
    },
  });
});

// ── GET /device/otp ─────────────────────────────────────────────────────

app.get("/device/otp", async (c) => {
  const { auth, timestamp, deviceId } = c.req.query();

  const _auth = crypto
    .createHash("sha256")
    .update(
      (process.env.OTP_SECRET || "") +
        String(Number(timestamp) + 300) +
        deviceId
    )
    .digest("hex");
  // CHANGED: Deno.env.get("OTP_SECRET") → process.env.OTP_SECRET
  // KEPT: crypto.createHash — works identically on Node.js

  if (
    auth !== _auth ||
    !timestamp ||
    c.req.header("User-Agent") != process.env.OTP_USER_AGENT ||
    // CHANGED: Deno.env.get("OTP_USER_AGENT") → process.env.OTP_USER_AGENT
    !validateUUID(deviceId)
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
  if (!deviceId || !deviceKey) {
    return c.json({ code: 400, message: "Missing parameters", data: {} });
  }
  const token = await createToken(
    { deviceId, deviceKey },
    60 * 60,
    process.env.JWT_SECRET || ""
  );
  return c.json({ code: 200, message: "Token created", data: { token } });
});

// ── GET /auth/token ─────────────────────────────────────────────────────

app.get("/auth/token", async (c) => {
  const payload = c.get("jwtPayload");
  if (!payload) {
    return c.json({ code: 400, message: "Invalid token", data: {} });
  }
  const token = await createToken(
    payload,
    60 * 60,
    process.env.JWT_SECRET || ""
  );
  return c.json({ code: 200, message: "Token created", data: { token } });
});

// ── POST /auth/on ───────────────────────────────────────────────────────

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

    userRef.collection("activities").add({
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
  const { settings } = await c.req.json();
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
// CHANGED: Deno.serve(app.fetch) is removed.
// The app is exported as a module and consumed by api/[[...route]].ts
// via the @hono/node-server handle() adapter.
export default app;
```

### 5.6 `src/utils/jwtToken.ts` [MODIFIED]

**This file requires a significant rewrite.** The original imports `djwt` (a Deno-only library via URL) and uses top-level `await` to import a `CryptoKey`. The replacement uses Hono's built-in JWT functions.

#### Before (Deno Deploy)

```typescript
import {
  create, getNumericDate, Header, Payload, verify, decode,
} from "https://deno.land/x/djwt@v2.4/mod.ts";
import "@std/dotenv/load";

const encoder = new TextEncoder();
const keyBuf = encoder.encode(Deno.env.get("JWT_SECRET"));
const jwtKey = await crypto.subtle.importKey(
  "raw", keyBuf, { name: "HMAC", hash: "SHA-256" }, true, ["sign", "verify"],
);

const createToken = async (data: any, expire: number) => {
  const header: Header = { alg: "HS256", typ: "JWT" };
  return await create(header, { ...data, exp: getNumericDate(expire) }, jwtKey);
};
// ...
```

#### After (Vercel Node.js)

```typescript
import { sign, verify, decode } from "hono/jwt";

// REMOVED: djwt URL import — Deno-only library
// REMOVED: @std/dotenv/load — Vercel injects env at runtime
// REMOVED: Deno.env.get("JWT_SECRET") — moved to function parameter
// REMOVED: Top-level await for crypto.subtle.importKey
//          hono/jwt accepts a raw string secret, no CryptoKey needed

const createToken = async (data: any, expire: number, secret: string) => {
  // CHANGED: secret is now a function parameter (passed from route handlers)
  const payload = {
    ...data,
    exp: Math.floor(Date.now() / 1000) + expire,
    // CHANGED: getNumericDate(expire) → manual epoch arithmetic
  };
  return await sign(payload, secret);
  // CHANGED: create(header, payload, cryptoKey) → sign(payload, secretString)
};

const verifyToken = async (token: string, secret: string) => {
  // CHANGED: added `secret` parameter
  try {
    return await verify(token, secret);
  } catch (e) {
    return false;
  }
};

const decodeToken = (token: string) => {
  try {
    return decode(token);
  } catch (e) {
    return { header: {}, payload: {} };
  }
};

export { createToken, verifyToken, decodeToken };
```

**Impact on callers**: Every call to `createToken()` in `src/app.ts` now passes `process.env.JWT_SECRET || ""` as the third argument. This is already reflected in the `src/app.ts` code in Section 5.5.

**Token compatibility**: Both `djwt` and `hono/jwt` use HMAC-SHA256 (HS256) by default. As long as the same `JWT_SECRET` string is used, tokens generated by the old system will be verifiable by the new system. **No token rotation is needed.**

### 5.7 `src/utils/hashDeviceKey.ts` [UNCHANGED]

```typescript
import crypto from 'node:crypto';
const hashDeviceKey = (deviceKey: string) => {
    return crypto.createHash('sha256').update(deviceKey).digest('hex');
};
export default hashDeviceKey;
```

No changes needed. `node:crypto` works natively on Node.js.

### 5.8 `src/utils/generateOTP.ts` [UNCHANGED]

Pure JavaScript. No Deno APIs. No changes needed.

### 5.9 `src/utils/validateUUID.ts` [UNCHANGED]

Pure JavaScript (RegExp only). No changes needed.

### 5.10 `src/utils/pushNotification.ts` [MODIFIED]

Only the import path changes — remove the `npm:` prefix:

```diff
-import { getMessaging } from "npm:firebase-admin/messaging";
+import { getMessaging } from "firebase-admin/messaging";
```

The rest of the file is identical.

#### Full file after change:

```typescript
// Push Notification

import {
  getMessaging,
} from "firebase-admin/messaging";

const pushNotification = async(body: string, title: string, fcmTokens: string[]) => {
    console.log('Sending push notification to tokens: ' + fcmTokens);
    const response = await getMessaging().sendEachForMulticast({
        tokens: fcmTokens,
        notification: {
            title,
            body,
        },
    });
    const failedTokens: string[] = [];
    if (response.failureCount > 0) {
        response.responses.forEach((resp, idx) => {
            if (!resp.success) {
                failedTokens.push(fcmTokens[idx]);
            }
        });
    }
    console.log('List of tokens that caused failures: ' + failedTokens);
    return response;
}

export { pushNotification };
```

### 5.11 `.gitignore` [MODIFIED]

Add these entries:

```gitignore
# Vercel
.vercel/

# Node
node_modules/

# Env (local dev)
.env
.env.local
.env.production
```

> `node_modules/` is already in the current `.gitignore`. Just ensure `.vercel/` is added.

---

## 6. Environment Variables

All env vars currently set in the Deno Deploy dashboard must be set in the Vercel project dashboard.

### Setting variables in Vercel Dashboard

1. Go to your project in https://vercel.com/dashboard
2. Navigate to **Settings → Environment Variables**
3. Add each variable:

| Variable Name | Environments | Notes |
|---|---|---|
| `FIREBASE_PROJECT_ID` | Production, Preview, Development | `lumisafe-app` |
| `FIREBASE_CLIENT_EMAIL` | Production, Preview, Development | Service account email |
| `FIREBASE_PRIVATE_KEY` | Production, Preview, Development | Base64-encoded private key |
| `FIREBASE_DATABASE_URL` | Production, Preview, Development | `https://lumisafe-app.firebaseio.com` |
| `JWT_SECRET` | Production, Preview, Development | JWT signing secret |
| `OTP_SECRET` | Production, Preview, Development | OTP auth hash secret |
| `OTP_USER_AGENT` | Production, Preview, Development | `Lumisafe/Client` |

> **Sensitive variables** (`FIREBASE_PRIVATE_KEY`, `JWT_SECRET`, `OTP_SECRET`): Mark these as "Sensitive" in the Vercel dashboard so they are encrypted and not shown in logs.

### For local development

Create a `.env.local` file in the project root (Vercel's convention for local env):

```ini
FIREBASE_PROJECT_ID=lumisafe-app
FIREBASE_CLIENT_EMAIL=firebase-adminsdk-rcgk7@lumisafe-app.iam.gserviceaccount.com
FIREBASE_PRIVATE_KEY="LS0tLS1C..."
FIREBASE_DATABASE_URL=https://lumisafe-app.firebaseio.com
JWT_SECRET="Lum!$@f3JW7K3y.$3cR3+D3n0.v0.JuN.0ct2024#"
OTP_SECRET="Lum!@f3/Auth"
OTP_USER_AGENT="Lumisafe/Client"
```

The `vercel dev` command automatically loads `.env.local`.

---

## 7. JWT Migration: `djwt` → `hono/jwt`

### API comparison

| Aspect | Before (`djwt`) | After (`hono/jwt`) |
|---|---|---|
| Import | `https://deno.land/x/djwt@v2.4/mod.ts` | `hono/jwt` |
| Create token | `create(header, payload, cryptoKey)` | `sign(payload, secretString)` |
| Verify token | `verify(token, cryptoKey)` | `verify(token, secretString)` |
| Decode token | `decode(token)` | `decode(token)` |
| Key type | `CryptoKey` (via `crypto.subtle.importKey`) | `string` (raw secret) |
| Expiry helper | `getNumericDate(seconds)` | `Math.floor(Date.now() / 1000) + seconds` |

### Compatibility guarantee

Both libraries produce **standard JWT tokens** with the HS256 algorithm. The signing input is:
```
HMAC-SHA256(base64url(header) + "." + base64url(payload), secret)
```

As long as the same `JWT_SECRET` string is used, tokens from the old Deno system will be valid on the new Vercel system, and vice versa. **Zero downtime, no token rotation needed.**

### Middleware consistency

Hono's `jwt()` middleware (used on `/auth/*` routes) already uses `hono/jwt` internally. By switching `jwtToken.ts` to also use `hono/jwt`, the entire application uses one JWT implementation — no mixed-library edge cases.

---

## 8. CI/CD: Vercel Git Integration

### Setup steps

1. **Connect your repository** to Vercel:
   - Go to https://vercel.com/new
   - Import the `lumisafe-api` GitHub repository
   - Select **Framework Preset**: `Other`
   - Leave **Build Command** and **Output Directory** blank (Vercel auto-detects serverless functions in `api/`)
   - Click **Deploy**

2. **Set environment variables** (see Section 6)

3. **Done.** Every push to `main` will auto-deploy to production. Pull requests get preview deployments.

### What to do with the old GitHub Actions workflow

**Delete** `.github/workflows/deploy.yml`. It targets Deno Deploy and is no longer needed. Vercel's Git integration replaces it entirely.

### Deployment flow

```
Developer pushes to main
        │
        ▼
Vercel detects push (Git webhook)
        │
        ▼
Vercel runs: npm install → build serverless functions
        │
        ▼
Serverless function deployed to iad1 (US East)
        │
        ▼
Live at https://lumisafe-api.vercel.app (or custom domain)
```

---

## 9. Local Development

```bash
# Install dependencies
npm install

# Pull environment variables from Vercel (optional, if already configured)
npx vercel env pull .env.local

# Start local dev server
npx vercel dev
# → Starts on http://localhost:3000
```

### Comparison to current setup

| | Before (Deno Deploy) | After (Vercel) |
|---|---|---|
| Command | `deno task start` | `npx vercel dev` |
| Port | 8000 (Deno default) | 3000 (Vercel default) |
| Hot reload | `--watch` flag | Built into `vercel dev` |
| Env file | `.env` (via `@std/dotenv`) | `.env.local` (via Vercel CLI) |
| Runtime | Deno | Node.js 20.x |

### Alternative: use `tsx` for faster iteration

If `vercel dev` feels slow, you can add a lightweight dev script:

```bash
npm install -D tsx
```

Add to `package.json`:
```json
"scripts": {
  "dev:local": "tsx watch src/app.ts"
}
```

And add a small dev entry point at the bottom of `src/app.ts` (guarded):
```typescript
// Only runs in local development, not on Vercel
if (process.env.NODE_ENV !== "production" && !process.env.VERCEL) {
  const { serve } = await import("@hono/node-server");
  serve({ fetch: app.fetch, port: 3000 });
  console.log("Server running on http://localhost:3000");
}
```

---

## 10. Testing & Verification Checklist

After migration, verify every route produces identical responses:

```bash
BASE_URL="http://localhost:3000"  # or your deployed Vercel URL

# 1. GET / — should return welcome JSON
curl -s "$BASE_URL/" | jq .

# 2. GET /device/otp — test OTP generation
#    (requires valid auth, timestamp, deviceId query params)
curl -s "$BASE_URL/device/otp?auth=<AUTH>&timestamp=<TS>&deviceId=<UUID>" \
  -H "User-Agent: Lumisafe/Client" | jq .

# 3. POST /device — register device with OTP
curl -s -X POST "$BASE_URL/device" \
  -H "Content-Type: application/json" \
  -d '{"name":"TestDevice","type":"sensor","otp":"XXXX-XXXX"}' | jq .

# 4. GET /token — get JWT token
curl -s "$BASE_URL/token?deviceId=<ID>&deviceKey=<KEY>" | jq .

# 5. GET /auth/token — refresh token (requires Bearer auth)
curl -s "$BASE_URL/auth/token" -H "Authorization: Bearer <TOKEN>" | jq .

# 6. POST /auth/on — update device uptime
curl -s -X POST "$BASE_URL/auth/on" \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"deviceId":"<ID>","pingInterval":60}' | jq .

# 7. GET /auth/ping — heartbeat
curl -s "$BASE_URL/auth/ping" -H "Authorization: Bearer <TOKEN>" | jq .

# 8. POST /auth/push/all — push notification
curl -s -X POST "$BASE_URL/auth/push/all" \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"deviceId":"<ID>","timestamp":1700000000,"confidence":95}' | jq .

# 9. POST /auth/settings — update settings
curl -s -X POST "$BASE_URL/auth/settings" \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"settings":{"key":"value"}}' | jq .

# 10. GET /auth/settings — read settings
curl -s "$BASE_URL/auth/settings" -H "Authorization: Bearer <TOKEN>" | jq .
```

### Validation criteria

- [ ] All 10 endpoints return the same JSON shape as on Deno Deploy
- [ ] JWT tokens from the old Deno Deploy system are still accepted (same secret, same HS256 algorithm)
- [ ] Firebase Firestore reads/writes work (`preferRest: true`)
- [ ] Push notifications are delivered via FCM
- [ ] OTP auth hash matches between old and new implementation (same `crypto.createHash` logic)
- [ ] No Firebase re-initialization errors on warm function invocations (`getApps().length` guard)
- [ ] Cold start time is acceptable (< 3 seconds for Firebase init)
- [ ] No CORS issues (add `cors()` middleware from Hono if needed for browser clients)

---

## 11. Rollback Plan

Deno Deploy and Vercel can coexist since they're completely separate platforms:

1. **Keep the Deno Deploy project active** during migration
2. **Test on Vercel preview deployments** before merging to `main`
3. **DNS cutover**: Point your domain from Deno Deploy to Vercel via Vercel's Custom Domains
4. **If issues arise**: Revert DNS to point back to Deno Deploy (no code changes needed; the Deno Deploy project still has the old code on its own branch/deployment)

### Recommended migration sequence

```
1. Create Vercel project, deploy, test with preview URL
2. Verify all 10 endpoints with real Firebase data
3. Point custom domain to Vercel
4. Monitor for 24–48 hours
5. Decommission Deno Deploy project
6. Delete old files (Section 12)
```

---

## 12. Files to Delete

After migration is confirmed working, remove these Deno-specific files:

| File | Reason |
|---|---|
| `deno.json` | Replaced by `package.json` + `tsconfig.json` |
| `deno.lock` | Replaced by `package-lock.json` |
| `main.ts` | Replaced by `src/app.ts` + `api/[[...route]].ts` |
| `.github/workflows/deploy.yml` | Replaced by Vercel Git integration |
| `.env` | Replaced by `.env.local` (local) and Vercel Dashboard (production) |

---

## Summary of Changes by Risk Level

### 🟢 Low Risk (minimal/no behavior change)
- Import path changes: `npm:firebase-admin/*` → `firebase-admin/*`
- `Deno.env.get("X")` → `process.env.X`
- `Deno.serve(app.fetch)` → `export default app`
- `node:crypto` — **zero changes** (works natively on Node.js)
- `hashDeviceKey.ts` — **zero changes**
- `generateOTP.ts` — **zero changes**
- `validateUUID.ts` — **zero changes**

### 🟡 Medium Risk (library swap, needs verification)
- JWT library: `djwt` → `hono/jwt` (same algorithm, same secret → same tokens)
- Firebase initialization: top-level → `getApps().length` guarded singleton
- CI/CD: GitHub Actions → Vercel Git integration

### 🟢 Firebase on Node.js — **No Risk**
Unlike Cloudflare Workers (which requires `nodejs_compat` polyfills), Vercel's Node.js runtime runs the official `firebase-admin` SDK on its native platform. This is the SDK's primary target environment — no compatibility concerns.
