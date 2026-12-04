// Test simple de conexión Turso
// Ejecutar con: node test_turso.js

const fs = require('fs');
const path = require('path');

// 1. Leer .env.turso manualmente (porque dotenv no está instalado)
const envPath = path.join('G:\\curros\\ayamonte-org\\.env.turso');
let envContent = '';
try {
  envContent = fs.readFileSync(envPath, 'utf8');
} catch (e) {
  console.error('❌ No se encuentra .env.turso');
  process.exit(1);
}

const envVars = {};
envContent.split('\n').forEach(line => {
  const trimmed = line.trim();
  if (trimmed && !trimmed.startsWith('#')) {
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim();
      const value = trimmed.slice(eqIdx + 1).trim();
      // Remover comillas si existen
      const cleanValue = value.replace(/^['"]|['"]$/g, '');
      envVars[key] = cleanValue;
    }
  }
});

// 2. Mostrar estado de variables configuradas
console.log('=== Estado Variables de Entorno ===\n');

const dbUrl = envVars.TURSO_DATABASE_URL;
const dbToken = envVars.TURSO_AUTH_TOKEN;

console.log('TURSO_DATABASE_URL:', dbUrl ? '✅ CONFIGURADO' : '❌ NO CONFIGURADO');
if (dbUrl) {
  console.log('  Valor:', dbUrl.substring(0, 50) + (dbUrl.length > 50 ? '...' : ''));
}

console.log('TURSO_AUTH_TOKEN:', dbToken ? '✅ CONFIGURADO' : '❌ NO CONFIGURADO');
if (dbToken) {
  console.log('  Longitud:', dbToken.length, 'caracteres');
  console.log('  Prefix:', dbToken.substring(0, 20) + '...');
}

console.log('\nOtras variables relevantes:');
console.log('  PORT:', envVars.PORT || 'no set');
console.log('  NODE_ENV:', envVars.NODE_ENV || 'no set');
console.log('  HOST:', envVars.HOST || 'no set');

// 3. Verificar archivo schema_turso.sql
const schemaPath = path.join('G:\\curros\\ayamonte-org\\schema_turso.sql');
const schemaExists = fs.existsSync(schemaPath);
console.log('\nschema_turso.sql:', schemaExists ? '✅ EXISTE' : '❌ NO ENCONTRADO');
if (schemaExists) {
  const schemaContent = fs.readFileSync(schemaPath, 'utf8');
  const tableCount = (schemaContent.match(/CREATE TABLE IF NOT EXISTS/g) || []).length;
  console.log('  Tablas definidas:', tableCount);
}

// 4. Verificar server/database_turso.js
const dbModulePath = path.join('G:\\curros\\ayamonte-org\\server\\database_turso.js');
const dbModuleExists = fs.existsSync(dbModulePath);
console.log('\nserver/database_turbo.js:', dbModuleExists ? '✅ EXISTE' : '❌ NO ENCONTRADO');
if (dbModuleExists) {
  const dbContent = fs.readFileSync(dbModulePath, 'utf8');
  const hasUrl = dbContent.includes('TURSO_DATABASE_URL');
  const hasFetch = dbContent.includes('node-fetch') || dbContent.includes('fetch');
  console.log('  Referencia URL:', hasUrl ? '✅' : '❌');
  console.log('  Usa fetch:', hasFetch ? '✅' : '❌');
}

console.log('\n=== Resumen ===');
const allGood = dbUrl && dbToken && schemaExists && dbModuleExists;
console.log(allGood ? '✅ TODOS LOS REQUERIMENTOS PRESENTES' : '� Algunos elementos faltantes');
process.exit(allGood ? 0 : 1);