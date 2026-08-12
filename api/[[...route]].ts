import { handle } from "@hono/node-server/vercel";
import app from "../src/app.js";

const nodeHandler = handle(app);

export default function handler(req: any, res: any) {
  const invokePath = req.headers["x-invoke-path"];
  if (invokePath && typeof invokePath === "string") {
    const invokeQuery = req.headers["x-invoke-query"];
    const query = invokeQuery && typeof invokeQuery === "string" ? `?${invokeQuery}` : "";
    req.url = `${invokePath}${query}`;
  }
  return nodeHandler(req, res);
}
