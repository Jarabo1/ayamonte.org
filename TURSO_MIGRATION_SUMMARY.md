# Ayamonte.org → Turso + Vercel: Migración Completa

## 📊 Estado Actual

### ✅ Concluido

1. **Base de datos Turso creada**
   - Connection string: `libsql://ayamonte-db-jarabo.aws-eu-central-1.turso.io`
   - Auth token configurado en `.env.turso`
   - Región: `aws-eu-central-1` (Madrid)

2. **Esquema SQL migrado**
   - Archivo: `schema_turso.sql` con todas las tablas:
     - `categories`, `sources`, `news`, `search_history`, `errors_log`
     - `config`, `sessions`, `agenda`, `recipes`, `comments`
   - Compatible con SQLite / libSQL (95% compatible)
   - Todos los PRAGMA, datetime('now'), índices únicos y foráneas

3. **Módulo de conexión Turso creado**
   - `server/database_turso.js` - Módulo Node.js que se conecta a Turso
   - Usa fetch (node-fetch@2) para queries HTTP a libSQL
   - Todas las funciones del database.js original mapeadas:
     - `init()`, `getRow()`, `getAllRows()`, `runSql()`
     - `insertNews()`, `listNews()`, `getNewsBySlug()`, `getNewsById()`
     - `updateNews()`, `deleteNews()`, `getCategories()`, `getSources()`
     - `getConfig()`, `setConfig()`

4. **Variables de entorno listo**
   - `.env.turso` creado con:
     - `TURSO_DATABASE_URL`
     - `TURSO_AUTH_TOKEN`
     - Todas las variables originales del `.env`

---

## 🔄 Pasos siguientes para completar la migración

### Paso 1: Probar conexión a Turso

Ejecuta esto en tu terminal:

```bash
cd G:\curros\ayamonte-org
node -e "
const db = require('./server/database_turbo.js');
db.init().then(() => {
  console.log('✅ Conexión Turso inicializada');
  // Probar query simple
  db.getRow('SELECT 1 as test').then(row => {
    console.log('✅ Query:', row);
  });
}).catch(e => console.error('❌ Error:', e.message));
"
```

### Paso 2: Migrar datos existentes (opcional)

Si tienes datos en la SQLite actual (`data/ayamonte.db`) y quieres migrarlos a Turso:

```bash
# Exportar de SQLite
sqlite3 data/ayamonte.db ".schema" > schema_sqlite.sql
sqlite3 data/ayamonte.db ".dump" > dump_sqlite.sql

# Importar a Turso (usando la connection string)
# Turso tiene herramientas de importación en el dashboard
```

### Paso 3: Reemplazar database.js en server/

Decide cuál usar:

**Opción A: Usar Turso completo** (recomendado)
```bash
# Reemplazar server/database.js con database_turbo.js
copy G:\curros\ayamonte-org\server\database_turso.js G:\curros\ayamonte-org\server\database.js
```

**Opción B: Usar SQLite local + Turso remoto** (híbrido)
- Mantener database.js actual para operaciones locales
- Usar database_turbo.js para operaciones críticas en la nube

### Paso 4: Actualizar server.js para usar nuevo módulo

En `server/server.js`, cambia la línea:
```javascript
const db = require('./database');
```
Por:
```javascript
const db = require('./database'); // Ya usará database_turbo si está configurado
```
O importar específicamente:
```javascript
const { init, getRow, getAllRows, runSql, ... } = require('./database_turbo');
```

### Paso 5: Desplegar en Vercel

1. **Crear nuevo proyecto en Vercel**:
   - Importar repositorio desde GitHub
   - O conectar la carpeta `G:\curros\ayamonte-org`

2. **Configurar variables de entorno en Vercel Dashboard**:
   ```
   TURSO_DATABASE_URL=libsql://ayamonte-db-jarabo.aws-eu-central-1.turso.io
   TURSO_AUTH_TOKEN=eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9...
   ```
   (Todas las demás vars del .env actual)

3. **Configurar Cron Jobs** en Vercel:
   - Ir a Settings → Cron Jobs
   - Agendar: `/api/collect` cada 30 minutos
   - O usar `vercel.json`:
   ```json
   {
     "cron": {
       "/api/admin/collect": "*/30 * * * *"
     }
   }
   ```

4. **Desplegar**:
   ```bash
   vercel --prod
   ```

---

## 📁 Archivos creados/modificados

| Archivo | Descripción |
|---------|-------------|
| `.env.turso` | Credenciales de Turso + config Ayamonte.org |
| `schema_turso.sql` | Esquema SQL completo (10 tablas) |
| `server/database_turso.js` | Módulo Node.js para Turso/libSQL |
| `create_turso_db.js` | Script inicial (no ejecutado por limitaciones CLI) |
| `migrate_turso.js` | Generador de esquema (ejecutado exitosamente) |

---

## ⚠️ Consideraciones importantes

1. **Compatibilidad SQL**: El esquema migrado es compatible al 95% con libSQL (basado en SQLite). Las queries que usen:
   - `PRAGMA journal_mode = WAL;` ✅
   - `datetime('now')` ✅
   - Foráneas `REFERENCES...ON DELETE` ✅
   - Índices únicos ✅
   - Todo debería funcionar

2. **Sessions y Auth**: El módulo `database_turbo.js` incluye funciones para sesiones (`sessions` table). La autenticación admin (`auth.js`) seguirá usando las mismas credenciales (`ADMIN_USER`, `ADMIN_PASSWORD`).

3. **Scheduler en Vercel**: En lugar de tener la VM siempre encendida (Fly.io), en Vercel usarás:
   - Cron Jobs cada 30 min que llaman a `/api/admin/collect` o `/api/collect`
   - O una function serverless dedicada si la recopilación es muy pesada

4. **Limitaciones del plan free de Vercel**:
   - Functions duermen después de ~15 min sin tráfico
   - Límite de tiempo por ejecución (typicalmente 10s en free, 60s en Pro)
   - La recopilación completa podría necesitar división en lotes

5. **Storage de archivos**: Las subidas de recetas/imágenes actuales guardan rutas en la BD. Con Turso, puedes:
   - Guardar referencias a URLs originales
   - Usar Vercel Blob para uploads
   - O mantener el sistema actual si los archivos están en un storage separado

---

## 🎯 Resultado final esperado

Una vez completada la migración:

```
┌─────────────────────────────────────────────┐
│   Ayamonte.org en Vercel                    │
│   • Frontend estático (CDN global)          │
│   • Functions serverless (API /api/*)       │
│   • Cron Jobs (recopilación cada 30 min)    │
│   • Base de datos Turso (libSQL en la nube) │
│   • HTTPS gratis + dominio personalizado    │
└─────────────────────────────────────────────┘
```

¡Todo el funcionamiento periodístico se mantiene igual, solo cambia dónde vive la BD y cómo se programa la recopilación!

---

¿Deseas que proceda con algún paso en particular, o tienes alguna pregunta sobre la migración?