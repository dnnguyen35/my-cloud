import express from "express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { ZodError } from "zod";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { readConfig } from "./config/env.js";
import { connect } from "./db/client.js";
import { google } from "./clients/google.js";
import { userStore } from "./repositories/users.js";
import { fileStore } from "./repositories/files.js";
import { accessService } from "./services/access.js";
import { HttpError } from "./services/policy.js";
import { authRoutes } from "./routes/auth.js";
import { fileRoutes } from "./routes/files.js";
import { uploadRoutes } from "./routes/uploads.js";

import { sharingService } from "./services/sharing.js";
import { sharingRoutes, publicRoutes } from "./routes/sharing.js";

import { thumbnailSender, thumbnails } from "./routes/thumb.js";
async function start() {
  const config = readConfig(process.env);
  const connection = connect(config);
  const users = userStore(connection.db),
    files = fileStore(connection.db),
    drive = google(config);
  const access = accessService(drive, users);
  const ctx = { config, drive, users, files, access };
  ctx.sharing = sharingService(ctx);
  ctx.sendThumbnail = thumbnailSender(ctx);
  try {
    await access.bootstrap(config.ADMIN_EMAIL);
    if (!config.PUBLIC_LINKS_ENABLED) await files.disableAll();
  } catch (error) {
    await connection.close();
    throw error;
  }
  const app = express(),
    api = express.Router();
  app.disable("x-powered-by");
  app.set("trust proxy", config.TRUST_PROXY);
  app.set("json replacer", (_, v) => (typeof v === "bigint" ? String(v) : v));
  app.use(
    helmet({
      referrerPolicy: { policy: "no-referrer" },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          frameAncestors: ["'none'"],
          baseUri: ["'none'"],
          objectSrc: ["'none'"],
          frameSrc: ["https://drive.google.com"],
          connectSrc: ["'self'", "https://www.googleapis.com", "https://*.googleusercontent.com"],
          imgSrc: ["'self'", "data:", "blob:"],
          upgradeInsecureRequests: config.NODE_ENV === "production" ? [] : null,
        },
      },
    }),
  );
  app.get("/healthz", (req, res) => res.json({ ok: true }));
  app.get("/readyz", async (req, res) => {
    try {
      await connection.check();
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });
  app.use("/api", api);
  api.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    const requestId = randomUUID();
    res.set("X-Request-ID", requestId);
    if (req.method !== "GET")
      res.on("finish", () =>
        console.info(
          JSON.stringify({
            requestId,
            time: new Date(),
            actor: req.user?.id.toString(),
            action: req.route?.path,
            method: req.method,
            status: res.statusCode,
          }),
        ),
      );
    next();
  });
  api.use(cookieParser(), express.json({ limit: "256kb" }));
  publicRoutes(api, ctx);
  authRoutes(api, ctx);
  fileRoutes(api, ctx);
  sharingRoutes(api, ctx);
  thumbnails(api, ctx);
  uploadRoutes(api, ctx);
  api.use((req, res) => res.status(404).json({ message: "Không tìm thấy." }));
  const dist = fileURLToPath(new URL("../../frontend/dist/", import.meta.url));
  app.use(
    "/assets",
    express.static(dist + "assets", { immutable: true, maxAge: "1y" }),
  );
  app.use("/brand", express.static(dist + "brand"));
  app.get(["/", "/s/:token"], async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (req.params.token) {
      const row =
        config.PUBLIC_LINKS_ENABLED &&
        /^[\w-]{22}$/.test(req.params.token) &&
        (await files.byToken(req.params.token));
      if (!row?.inScope || row.isTrashed)
        return res.status(404).send("Liên kết này không còn dùng được.");
    }
    res.sendFile(dist + "index.html");
  });
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status =
      error instanceof HttpError
        ? error.status
        : error instanceof ZodError || error.type === "entity.parse.failed"
          ? 400
          : error.type === "entity.too.large"
            ? 413
            : error.code === "ER_DUP_ENTRY"
              ? 409
              : 503;
    if (status === 503) res.set("Retry-After", "5");
    res.status(status).json({
      message:
        error instanceof HttpError
          ? error.message
          : status === 409
            ? "Mục đã tồn tại."
            : status === 400
              ? "Dữ liệu không hợp lệ."
              : "Dịch vụ chưa sẵn sàng. Vui lòng thử lại.",
    });
  });
  const server = app.listen(
    config.PORT,
    config.DEPLOY_PROFILE === "vps" ? "127.0.0.1" : "0.0.0.0",
    () => console.info("Listening on", config.PORT),
  );
  const stop = () =>
    server.close(async () => {
      await connection.close();
    });
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
start().catch((e) => {
  console.error(
    "Startup failed:",
    e instanceof ZodError
      ? e.issues.map((i) => i.path.join("."))
      : e.code || "Check database, Admin and Drive access",
  );
  process.exitCode = 1;
});
