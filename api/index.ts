/**
 * Vercel Serverless Function — точка входа для всех запросов /api/*
 * Fastify-приложение инициализируется один раз (тёплый инстанс между вызовами).
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import app from '../server/src/app.js'

await app.ready()

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  app.server.emit('request', req, res)
}
