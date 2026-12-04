// Setup Turso connection for Ayamonte.org
// Usage: node setup_turso.js <connection-string> <auth-token>
const connectionString = process.argv[2] || 'libsql://ayamonte-db-jarabo.aws-eu-central-1.turso.io';
const authToken = process.argv[3] || 'eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJhIjoicnciLCJleHAiOjE3OTg5MjA1MzIsImlhdCI6MTc5NjMyODUzMiwiaWQiOiIwMWEyM2Q4NC0yNTAxLTc3OGQtYTNhZS05NjZlYjlhNTBiMDMiLCJraWQiOiJ4SG9udHJiTUZqT3VZaUJ6YkJVcWhRblczVXRfWjN3Rzk2UDJ2Z3pOV3NrIiwicmlkIjoiYmUwYmZiMjUtOWIzMy00NDhiLWI0MDEtMGFlNjMzNmJjYmJmIn0.QrI8nzVmf84uGWZGh7UxNg0zDmsNndR9_19RErtlSep06nVDh8LBfLOV8QyFkLpKxDDEJmxsxX2M9GThu9PoDw';

// Write .env.turso file
const envContent = `# Turso Database Configuration
TURSO_DATABASE_URL=${connectionString}
TURSO_AUTH_TOKEN=${authToken}

// Ayamonte.org config (same as current .env)
PORT=3000
HOST=127.0.0.1
NODE_ENV=development
SITE_NAME=Ayamonte.org
DB_PATH=data/ayamonte.db  # This will be overridden by Turso
ADMIN_USER=Ayamonte
ADMIN_PASSWORD=Aya21400
SESSION_SECRET=ayamonte-org-session-secret-key-2026
AUTO_COLLECT_MINUTES=30
PUBLICATION_MODE=auto
SEARCH_PROVIDER=none
SEARCH_API_KEY=
AI_PROVIDER=none
AI_API_KEY=
AI_API_URL=
AI_MODEL=
`;

require('fs').writeFileSync('G:\\curros\\ayamonte-org\\.env.turso', envContent);
console.log('.env.turso creado exitosamente');

// Display instructions
console.log(`
========================================
Base de datos Turso configurada:

Connection String: ${connectionString}
Auth Token: Configurado

Próximos pasos:
1. Revisa el archivo .env.turso
2. Importaremos el esquema SQLite → Turso a continuación
3. Probaremos la conexión

El esquema de base de datos actual (server/database.js) tiene estas tablas principales:
- categories, sources, news, config, agenda, recipes, comments, sessions

¿Deseas que proceda con la migración del esquema?
`);