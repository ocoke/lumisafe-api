import {
  create,
  getNumericDate,
  Header,
  Payload,
  verify,
  decode,
} from "https://deno.land/x/djwt@v2.4/mod.ts";
import "@std/dotenv/load";

const encoder = new TextEncoder();
const keyBuf = encoder.encode(Deno.env.get("JWT_SECRET"));
const jwtKey = await crypto.subtle.importKey(
  "raw",
  keyBuf,
  { name: "HMAC", hash: "SHA-256" },
  true,
  ["sign", "verify"],
);

const createToken = async (data: any, expire: number) => {
  const header: Header = { alg: "HS256", typ: "JWT" };
  return await create(header, {
    ...data,
    exp: getNumericDate(expire),
  }, jwtKey);
};

const verifyToken = async (token: string) => {
  try {
    return await verify(token, jwtKey);
  } catch (e) {
    return false;
  }
}

const decodeToken = (token: string) => {
  try {
    return decode(token);
  } catch(e) {
    return [];
  }
}

export { createToken, verifyToken, decodeToken };