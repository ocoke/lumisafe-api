import { handle } from "@hono/node-server/vercel";
import app from "../src/app.js";

const nodeHandler = handle(app);

export default function handler(req: any, res: any) {
  const invokePath = req.headers["x-invoke-path"] || req.headers["x-matched-path"];
  if (invokePath && typeof invokePath === "string" && !invokePath.startsWith("/api/index")) {
    const invokeQuery = req.headers["x-invoke-query"];
    const queryString = typeof invokeQuery === "string" && invokeQuery 
      ? `?${invokeQuery}` 
      : (req.url && req.url.includes("?") ? `?${req.url.split("?")[1]}` : "");
    req.url = `${invokePath}${queryString}`;
  }
  return nodeHandler(req, res);
}
