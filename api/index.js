'use strict';
/**
 * api/index.js — Punto de entrada serverless en Vercel para /api/*, /sitemap.xml y /robots.txt.
 */
const { handleRequest } = require('../server/server');

module.exports = async (req, res) => {
  return handleRequest(req, res, { serveStaticFiles: false });
};
