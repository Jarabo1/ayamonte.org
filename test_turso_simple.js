// Test simplificado: solo inicialización y estado
// Si init() no lanza error de auth, las credenciales son válidas

const fs = require('fs');
const path = require('path');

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

console.log('=== Test Conexión Turso (Simplificado) ===\n');
console.log('URL configurada:', dbUrl ? dbUrl.substring(0, 40) + '...' : 'N/A');
console.log('Token configurado:', dbToken ? 'Sí (' + dbToken.substring(0, 10) + '...)' : 'N/A');
console.log();

// Cargar módulo database_turso.js
console.log('Cargando módulo database_turbo.js...');
try {
  // Forzar tipo CommonJS y cargar
  const db = require(path.join('G:\\curros\\ayamonte-org\\server\\database_turso.js'));
  
  console.log('✅ Módulo cargado exitosamente\n');
  
  // Intentar inicializar (este es el test crítico)
  console.log('Ejecutando db.init()...');
  db.init().then(() => {
    console.log('✅ init() completado sin errores');
    console.log('   Estado conexión:', db.dbState ? db.dbState.connected : 'sin estado');
    console.log('   Última comprobación:', db.dbState ? new Date(db.dbState.lastCheck).toLocaleString() : 'N/A');
    
    // Intentar query simple
    return db.getRow('SELECT 1 as test').then(row => {
      console.log('✅ Query SELECT 1 exitosa:', row);
      console.log('\n🎉 ¡Todo funcional! El módulo Turso está listo.');
      process.exit(0);
    });
  }).catch(err => {
    console.log('❌ Error durante init():', err.message);
    // Verificar si es error de auth vs error de red
    if (err.message.includes('auth') || err.message.includes('token')) {
      console.log('   → Posible problema de credenciales de auth token');
    } else if (err.message.includes('connect') || err.message.includes('network')) {
      console.log('   → Problema de conectividad de red');
    } else {
      console.log('   → Otro error (puede ser esperado en entorno de prueba)');
    }
    process.exit(1);
  });
} catch (err) {
  console.log('❌ Error cargando módulo:', err.message);
  process.exit(1);
}