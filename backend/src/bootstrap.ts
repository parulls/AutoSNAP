import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { json, type ErrorRequestHandler } from "express";
import { JSON_RPC_BYTES } from "./json-limit";
import { AppModule } from "./app";
import { DatabaseService } from "./database.service";
import { initializeLocalSecurity } from "./local-security";
import { requireTrustedProxy } from "./http-security";

/** Shared bootstrap for the local listener and Vercel's request-bound adapter. */
export async function createApplication(){
  const app=await NestFactory.create(AppModule,{logger:["error","warn","log"],bodyParser:false});
  app.use(requireTrustedProxy);
  app.use(json({limit:JSON_RPC_BYTES,strict:true}));
  const rejectOversizedJson: ErrorRequestHandler = (error, _req, res, next) => {
    const parsed = error as { type?: string; status?: number };
    if (parsed.type === "entity.too.large" || parsed.status === 413) {
      res.status(413).json({ error: "Ukuran request melebihi batas. JSON maksimal 1 MB.", code: "PAYLOAD_TOO_LARGE" });
      return;
    }
    next(error);
  };
  app.use(rejectOversizedJson);
  try{
    await app.init();
    await initializeLocalSecurity(app.get(DatabaseService),process.cwd());
    return app;
  }catch(error){await app.close();throw error;}
}
