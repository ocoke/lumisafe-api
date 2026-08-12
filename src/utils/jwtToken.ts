import { sign, verify, decode } from "hono/jwt";

const createToken = async (data: any, expire: number, secret: string) => {
  const payload = {
    ...data,
    exp: Math.floor(Date.now() / 1000) + expire,
  };
  return await sign(payload, secret, "HS256");
};

const verifyToken = async (token: string, secret: string) => {
  try {
    return await verify(token, secret, "HS256");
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