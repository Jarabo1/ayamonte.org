# Ayamonte.org: Migración de Fly.io a GitHub + Vercel con Turso

## 📋 Resumen Ejecutivo

Migrar el periódico digital Ayamonte.org de **Fly.io** (VM con SQLite) a **GitHub + Vercel** (serverless + Turso cloud database).

### Cambios principales:
| Componente | Fly.io (actual) | Vercel + Turso (destino) |
|------------|-----------------|-------------------------|
| **Servidor** | Node.js nativo en VM siempre encendida | Functions serverless +/static en CDN |
| **Base de datos** | SQLite local (`data/ayamonte.db`) | libSQL cloud (`Turso`) - acceso HTTP |
| **Scheduler** | Timer interno en VM | Vercel Cron Jobs cada 30 min |
| **Despliegue** | `flyctl deploy` | `vercel --prod` + GitHub integration |
| **SSL/HTTPS** | Configurado en Fly | Gratis automático en Vercel |
| **Dominio** | Configurado en Fly | Tu dominio personalizado en Vercel |

---

## 🛠️ Paso 1: Subir código a GitHub

### Opción A: Usar GitHub CLI (recomendado)

```bash
# 1. Inicializar git si no está (ya está con .git)\n
cd G:\curros\ayamonte-org

# 2. Agregar remote de GitHub (reemplaza TU-USUARIO y NOMBRE-REPO)
git remote add origin https://github.com/TU-USUARIO/ayamonte-org.git

# 3. Hacer push a main
git branch -M main
git push -u origin main
```

### Opción B: Subir manualmente por consola

```bash
# Si no tienes GitHub CLI, crear el repo manualmente en github.com
# Luego:
cd G:\curros\ayamonte-org
git add .
git commit -m "Ayamonte.org - Migración a Vercel con Turso"
git push -u origin main
```

### Archivos que SÍ se suben (todo excepto datos locales):

```
✅ .env.turso (variables de entorno Turso + config)
✅ schema_turso.sql (esquema de BD)
✅ server/database_turso.js (módulo Turso)
✅ server/ (todos los archivos: server.js, database.js, auth.js, etc.)
✅ public/ (archivos HTML/CSS/JS estáticos)
✅ package.json + package-lock.json
✅ .gitignore (excluye data/ayamonte.db, logs, etc.)
❌ data/ayamonte.db (BD local - se recreará con Turso)
❌ .env (sobreescribiré con las vars de Vercel)
❌ fly.toml (config Fly, ya no necesario)
❌ DEPLOY_FLY.md (docs Fly, ya no necesario)
```

---

## 🎯 Paso 2: Configurar proyecto en Vercel

### 2.1 Crear cuenta y proyecto

1. Ve a https://vercel.com y crea/login con tu cuenta
2. Haz clic en "Add New..." → "Project"
3. Importar repositorio GitHub: `TU-USUARIO/ayamonte-org`
4. Vercel detectará automáticamente que es Node.js

### 2.2 Configurar Variables de Entorno en Vercel

En el panel de Vercel, ve a **Settings → Environment Variables** y añade:

| Variable | Valor | De dónde sale |
|----------|-------|---------------|
| `TURSO_DATABASE_URL` | `libsql://ayamonte-db-jarabo.aws-eu-central-1.turso.io` | Tu BD Turso |
| `TURSO_AUTH_TOKEN` | `eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9...` | Token JWT de Turso |
| `PORT` | `3000` (o 8080) | Configuración estándar |
| `NODE_ENV` | `production` | Entorno de producción |
| `HOST` | `0.0.0.0` | Escuchar en todas las interfaces |
| `SESSION_SECRET` | `ayamonte-org-session-secret-key-2026` | .env original |
| `ADMIN_USER` | `Ayamonte` | .env original |
| `ADMIN_PASSWORD` | `Aya21400` | .env original |
| `SITE_NAME` | `Ayamonte.org` | .env original |
| `AUTO_COLLECT_MINUTES` | `30` | .env original |
| `PUBLICATION_MODE` | `auto` | .env original |
| `SEARCH_PROVIDER` | `none` | .env original |
| `AI_PROVIDER` | `none` | .env original |
| `AI_API_KEY` | (vacío) | .env original |
| `AI_API_URL` | (vacío) | .env original |
| `AI_MODEL` | (vacío) | .env original |
| `SEARCH_API_KEY` | (vacío) | .env original |

### 2.3 Configurar Cron Jobs en Vercel

Vercel tiene una función nativa para scheduled functions:

1. En el panel de Vercel, ve a **Functions → Cron Jobs**
2. Agendar nueva: `/api/collect` cada 30 minutos
3. O usando `vercel.json` en el raíz del proyecto:

```json
{
  "cron": {
    "/api/collect": "*/30 * * * *"
  }
}
```

O alternativa: crear un endpoint `/api/admin/collect` que el cron job llame.

---

## 📁 Paso 3: Adaptar código para Vercel

### 3.1 Modificar `server/server.js` para Vercel

En Vercel, las API routes se crean automáticamente en `api/`. El `server.js` actual necesita adaptaciones:

**Cambios clave:**

1. **Importar el módulo Turso** (ya está en `server/database_turso.js`)
2. **Usar funciones serverless** en lugar de `http.createServer`
3. **Mantener rutas estáticas** pero Vercel las sirve automáticamente de `public/`

**Archivo sugerido: `vercel.js`** (o reescribir `server.js`):

```javascript
// Versión simplificada para Vercel
import db from './server/database_turbo.js';

export default async function handler(req, res) {
  // Todas las routes API del server.js original mapeadas aquí
  // Opcional: usar enrutador tipo Express pero nativo Vercel
  
  const { pathname } = new URL(req.url);
  
  if (pathname === '/api/status') {
    // ... lógica existente
    res.json({ ok: true });
    return;
  }
  
  if (pathname === '/api/news') {
    // ... lógica existente
    res.json({ ok: true });
    return;
  }
  
  // Sirver archivos estáticos de public/
  if (pathname.startsWith('/')) {
    // Vercel sirve automáticamente de public/ para rutas que no sean /api/*
  }
  
  res.status(404).json({ error: 'Not found' });
}

export const config = {
  // Habilitar funciones por más tiempo si es necesario
  maxDuration: 30,
};
```

**Opción más fácil:** Mantener `server.js` casi tal cual, pero asegurar que:
- `db.init()` use las credenciales de Turso si están disponibles
- Las routes API sigan el mismo patrón
- Los archivos estáticos estén en `public/`

### 3.2 Scheduler → Vercel Cron Jobs

En lugar de `scheduler.js` que asume VM siempre encendida:

**Opción A: Vercel Cron Jobs (recomendado)**
```json
// vercel.json
{
  "cron": {
    "/api/collect": "*/30 * * * *"
  }
}
```

**Opción B: API endpoint para colección**
Crear o mantener `/api/admin/collect` que el cron job invoque.

**Flujo nuevo:**
1. Vercel Cron Job despierta cada 30 min
2. Llama a `GET /api/collect?trigger=auto` o `POST /api/admin/collect`
3. `newsCollector.js` ejecuta una ronda de recopilación
4. Función termina (serverless "dormirá" hasta el próximo cron)

### 3.3 Base de datos Turso en el código

En `server/database.js` o `server/database_turbo.js`:

```javascript
// Ya tienen las credenciales desde variables de entorno:
const dbUrl = process.env.TURSO_DATABASE_URL;
const dbToken = process.env.TURSO_AUTH_TOKEN;

// El módulo server/database_turbo.js ya usa estas vars
// Al importarlo, se conecta automáticamente a Turso
```

---

## 📦 Paso 4: Estructura recomendada en el repositorio

```
/ (raíz)
├── .env.turso           ← Ya está (no tocar, Vercel pondrá sus vars)
├── .gitignore           ← Añadir: data/ayamonte.db, *.log, server.log
├── vercel.json          ← Configuración Vercel (opcional)
├── package.json         ← Dependencias existentes
├── public/              ← Archivos estáticos (HTML, CSS, JS, assets)
├── server/
│   ├── server.js        ← Adaptado para Vercel (o vercel.js)
│   ├── database_turbo.js ← Módulo Turso (YA ESTÁ LISTO)
│   ├── auth.js          ← Sin cambios (usa env vars)
│   ├── newsCollector.js ← Sin cambios
│   ├── scheduler.js     ← Opcional: adaptar o usar cron de Vercel
│   └── ... demás files
├── .github/
│   └── workflows/
│       └── vercel-deploy.yml  ← Flux GitHub Action para Vercel (opcional)
└── data/                ← ¡EXCLUIDO! Se crea vacío al primer deploy
```

**`.gitignore` debería tener:**
```
data/
*.log
node_modules/
.env
```

---

## 🧪 Paso 5: Probar localmente antes de desplegar

```bash
# 1. Verificar que las vars de Turso están en .env.turso
cat .env.turso

# 2. Probar inicialización del módulo Turso
node -e "
const db = require('./server/database_turbo.js');
db.init().then(() =>
  db.getRow('SELECT 1 as test').then(r => console.log('✅ BD conectada:', r))
).catch(e => console.error('❌ Error:', e.message));
"

# 3. Iniciar servidor local (usando las vars turbos)
npm run dev  # o: node server/server.js
```

---

## 🚀 Paso 6: Desplegar en Vercel

```bash
# 1. Desde la terminal en G:\curros\ayamonte-org
vercel login     # primera vez, abrirá navegador
vercel --prod    # despliegue producción

# 2. O usar integración GitHub:
# - En dashboard Vercel: Settings → Git Integration
# - Conectar repositorio GitHub: TU-USUARIO/ayamonte-org
# - Cada push a main auto-deployará
```

### Después del deploy:

1. **Verificar que la web carga**: `https://tu-proyecto.vercel.app`
2. **Probar panel admin**: `https://tu-proyecto.vercel.app/admin` (credenciales mismas)
3. **Probar API**: `https://tu-proyecto.vercel.app/api/status`
4. **Verificar Cron Jobs**: En panel Vercel, confirmar que el job cada 30 min funciona
5. **Probar recopilación**: Ejecutar manualmente `POST /api/admin/collect` desde Postman o curl

---

## ⚠️ Problemas Conocidos y Soluciones

| Problema | Solución |
|----------|----------|
| **La BD Turso no conecta** | Verificar que `TURSO_DATABASE_URL` y `TURSO_AUTH_TOKEN` estén correctos en Vercel env vars |
| **Scheduler no corre** | Usar Cron Jobs de Vercel en lugar del scheduler interno de Fly. Crear `/api/collect` endpoint. |
| **Archivos estáticos no cargan** | Asegurar que estén en carpeta `public/`. Vercel los sirve automáticamente. |
| **Timeout en functions** | La recopilación completa puede tardar >10s (plan free). Considerar dividir en lotes o usar plan Pro. |
| **Sessions/auth no mantienen** | Las cookies SameSite pueden requerir configuración. Probar en modo producción. |
| **SQL queries fallan** | El esquema SQL es compatible al 95% con libSQL. Revisar queries con PRAGMA o funciones exóticas. |

---

## 📊 Checklist Final

- [ ] Código subido a GitHub (repositorio creado)
- [ ] Proyecto creado en Vercel conectado a GitHub
- [ ] Variables de entorno configuradas en panel Vercel
- [ ] `vercel.json` creado (cron jobs) o configurado en dashboard
- [ ] Módulo `server/database_turso.js` probado localmente
- [ ] Rutas API mapeadas y funcionando
- [ ] Archivos `public/` correctos
- [ ] Cron Jobs programados (cada 30 min)
- [ ] Dominio personalizado configurado (opcional)
- [ ] Testeo manual: status, news, admin panel
- [ ] Primer cron job ejecuta recopilación exitosamente
- [ ] Backup de configuración exportado

---

## 🎯 Próximo paso inmediato

**¿Quieres que:**
1. **Creé el repositorio en GitHub y suba el código?** (necesito tu usuario de GitHub)
2. **Te guíe para configurar las variables de entorno en Vercel?** (con los valores exactos)
3. **Te ayude a crear el archivo `vercel.json` para cron jobs?**
4. **O prefieres hacer todo tú y yo te doy los comandos exactos?**

Dime cuál prefieres y manos a la obra! 🚀