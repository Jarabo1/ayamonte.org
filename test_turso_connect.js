// Test de conexión REAL a Turso
// Ejecutar con: node test_turso_connect.js

const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');

// Leer credenciales de .env.turso
const envPath = path.join('G:\\curros\\ayamonte-org\\.env.turso');
let envContent = fs.readFileSync(envPath, 'utf8');
const envVars = {};
envContent.split('\n').forEach(line => {
  const trimmed = line.trim();
  if (trimmed && !trimmed.startsWith('#')) {
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim();
      const value = trimmed.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
      envVars[key] = value;
    }
  }
});

const dbUrl = envVars.TURSO_DATABASE_URL;
const dbToken = envVars.TURSO_AUTH_TOKEN;

console.log('=== Test Conexión Turso ===\n');
console.log('URL:', dbUrl);
console.log('Token length:', dbToken ? dbToken.length : 0);
console.log();

// 1. Probar conectividad básica con HEAD request
console.log('1. Probando conectividad básica...');
(async () => {
  try {
    const testUrl = dbUrl + '/.well-known';
    const res = await fetch(testUrl, {
      method: 'HEAD',
      headers: dbToken ? { 'Authorization': 'Bearer ' + dbToken } : {}
    });
    console.log('   HEAD request status:', res.status);
    console.log('   ✅ Conectividad básica OK\n');
    
    // 2. Probar usando el módulo database_turbo.js
    console.log('2. Probando módulo database_turbo.js...');
    const dbModule = require(path.join('G:\\curros\\ayamonte-org\\server\\database_turso.js'));
    
    const initResult = await dbModule.init();
    console.log('   ✅ Módulo init completado');
    console.log('   Estado conexión:', initResult.connected ? 'CONECTADO' : 'NO CONECTADO');
    console.log('   Última comprobación:', new Date(initResult.lastCheck).toLocaleString(), '\n');
    
    // Probar query simple
    if (initResult.connected) {
      const row = await dbModule.getRow('SELECT 1 as test_value');
      console.log('   ✅ Query simple exitosa:', row);
      
      // Probar obtener count de noticias
      const countResult = await dbModule.getValue('SELECT COUNT(*) AS total FROM news');
      console.log('   ✅ Total noticias en BD:', countResult);
      
      console.log('\n✅ ¡Todo funciona! Módulo Turso conectado y operacional');
    }
  } catch (err) {
    console.log('   ❌ Error:', err.message, '\n');
  }
  
  console.log('\n=== Test Finalizado ===');
})();