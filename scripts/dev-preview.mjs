// Vista previa local con recarga automática para desarrollar la web.
//
// Uso:
//   node scripts/dev-preview.mjs [puerto] [--sync]
//   npm run dev
//
// - Sirve la raíz del proyecto en http://127.0.0.1:8099 (sin caché).
// - Recarga el navegador cuando cambias HTML, JS, CSS o iconos.
// - Si un JS guardado tiene error de sintaxis, muestra el error en pantalla
//   y espera a que lo corrijas antes de recargar.
// - NO ejecuta bump-version, commit ni push: eso se hace al cerrar el bloque
//   de cambios (verificar-sintaxis-scripts.mjs + bump-version.js + push).
// - Con --sync también copia cada archivo cambiado a www/ y a los assets de
//   Android, útil si quieres probar con la WebView sin esperar a un deploy.
// - La app sigue apuntando al backend real de Render; el backend ya permite
//   CORS desde http://localhost y http://127.0.0.1. Para pruebas delicadas
//   (pagos, notificaciones) usa una cuenta de prueba.

import { createServer } from 'node:http';
import { readFile, stat, copyFile, mkdir } from 'node:fs/promises';
import { existsSync, readdirSync, statSync, watch } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, extname, normalize, dirname, relative, sep } from 'node:path';

const RAIZ = process.cwd();
const args = process.argv.slice(2);
const SYNC = args.includes('--sync');
const puertoArg = args.find((a) => /^\d+$/.test(a));
const PUERTO = Number(puertoArg || process.env.DEV_PREVIEW_PORT || 8099);

const CARPETAS_SYNC = ['www', 'android/app/src/main/assets/public'];
const EXTENSIONES_VIGILADAS = new Set(['.html', '.css', '.js', '.json', '.webmanifest', '.svg', '.png', '.webp', '.jpg', '.jpeg', '.gif', '.ico', '.woff', '.woff2']);

const TIPOS = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.txt': 'text/plain; charset=utf-8'
};

const clientesSSE = new Set();
const erroresJS = new Map();
const temporizadores = new Map();

// ------------------------------------------------------------------
// Recarga en el navegador (SSE) + overlay de errores de sintaxis
// ------------------------------------------------------------------
function enviarSSE(datos) {
    const texto = `data: ${JSON.stringify(datos)}\n\n`;
    for (const res of clientesSSE) {
        try { res.write(texto); } catch { clientesSSE.delete(res); }
    }
}

const SCRIPT_RECARGA = `
<script>
(function () {
    try {
        var es = new EventSource('/__dev/events');
        var overlay = null;
        function quitarOverlay() {
            if (overlay && overlay.parentElement) overlay.parentElement.removeChild(overlay);
            overlay = null;
        }
        function mostrarOverlay(msg) {
            if (!overlay) {
                overlay = document.createElement('div');
                overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(20,10,10,.92);color:#fff;font:14px/1.5 monospace;padding:24px;overflow:auto;white-space:pre-wrap;';
                document.body.appendChild(overlay);
            }
            overlay.textContent = 'DEV PREVIEW · Error al guardar:\\n\\n' + msg;
        }
        es.onmessage = function (ev) {
            var m;
            try { m = JSON.parse(ev.data); } catch (e) { return; }
            if (m.type === 'error') {
                mostrarOverlay(m.message);
            } else if (m.type === 'ok') {
                quitarOverlay();
            } else if (m.type === 'reload') {
                quitarOverlay();
                location.reload();
            }
        };
    } catch (e) { /* sin SSE: la página sigue funcionando */ }
})();
</script>`;

function htmlConRecarga(html) {
    if (html.includes('/__dev/events')) return html;
    const idx = html.toLowerCase().lastIndexOf('</body>');
    if (idx !== -1) return html.slice(0, idx) + SCRIPT_RECARGA + html.slice(idx);
    return html + SCRIPT_RECARGA;
}

// ------------------------------------------------------------------
// Servidor estático
// ------------------------------------------------------------------
const servidor = createServer(async (req, res) => {
    req.on('error', () => {});
    res.on('error', () => {});

    let ruta = decodeURIComponent((req.url || '/').split('?')[0]);

    if (ruta === '/__dev/events') {
        res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-store',
            'Connection': 'keep-alive',
            'Access-Control-Allow-Origin': '*'
        });
        res.write(': conectado\n\n');
        clientesSSE.add(res);
        const keepAlive = setInterval(() => {
            try { res.write(': ping\n\n'); } catch { /* noop */ }
        }, 25000);
        req.on('close', () => {
            clearInterval(keepAlive);
            clientesSSE.delete(res);
        });
        return;
    }

    if (ruta === '/' || ruta === '') ruta = '/index.html';
    const fichero = join(RAIZ, normalize(ruta).replace(/^([/\\])+/, ''));
    if (!fichero.startsWith(RAIZ)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('403');
        return;
    }

    try {
        const info = await stat(fichero);
        if (!info.isFile()) throw new Error('no es archivo');
        const ext = extname(fichero).toLowerCase();
        const datos = await readFile(fichero);
        let cuerpo = datos;
        if (ext === '.html') {
            cuerpo = Buffer.from(htmlConRecarga(datos.toString('utf8')), 'utf8');
        }
        res.writeHead(200, {
            'Content-Type': TIPOS[ext] || 'application/octet-stream',
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            'Pragma': 'no-cache',
            'Expires': '0'
        });
        res.end(cuerpo);
    } catch {
        try {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('404 ' + ruta);
        } catch { /* el cliente ya se fue */ }
    }
});

servidor.on('clientError', (err, socket) => {
    try { socket.destroy(); } catch { /* noop */ }
});

servidor.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
        console.error(`El puerto ${PUERTO} ya está ocupado. ¿Ya tienes el preview levantado? Prueba http://127.0.0.1:${PUERTO}/ o usa otro puerto: node scripts/dev-preview.mjs 8100`);
    } else {
        console.error('Error del servidor local:', err.message);
    }
    process.exit(1);
});

servidor.listen(PUERTO, '127.0.0.1', () => {
    console.log(`\nVista previa local:  http://127.0.0.1:${PUERTO}/`);
    console.log('Recarga automática activa en HTML, JS, CSS e iconos.');
    console.log('Cierra con Ctrl+C. No hace bump-version ni commit.');
    if (SYNC) {
        console.log('Modo --sync: los archivos cambiados también se copian a www/ y Android.');
    }
    console.log('');
});

// ------------------------------------------------------------------
// Sincronización opcional de archivos cambiados
// ------------------------------------------------------------------
async function sincronizar(fichero) {
    if (!SYNC) return;
    const rel = relative(RAIZ, fichero);
    if (!rel || rel.startsWith('..') || rel.split(sep).some((p) => ['node_modules', '.git', 'scripts', 'www', 'android'].includes(p))) return;
    for (const carpeta of CARPETAS_SYNC) {
        const destino = join(RAIZ, carpeta, rel);
        try {
            await mkdir(dirname(destino), { recursive: true });
            await copyFile(fichero, destino);
        } catch (e) {
            console.error(`No se pudo sincronizar ${rel} → ${carpeta}: ${e.message}`);
        }
    }
}

// ------------------------------------------------------------------
// Comprobación de sintaxis JS
// ------------------------------------------------------------------
function comprobarJS(fichero) {
    return new Promise((resolve) => {
        const hijo = spawn(process.execPath, ['--check', fichero], { stdio: ['ignore', 'ignore', 'pipe'] });
        let stderr = '';
        hijo.stderr.on('data', (d) => { stderr += String(d); });
        hijo.on('error', (e) => resolve({ ok: false, message: e.message }));
        hijo.on('close', (code) => resolve({ ok: code === 0, message: stderr.trim() }));
    });
}

async function procesarCambio(fichero) {
    if (!existsSync(fichero)) return;
    const ext = extname(fichero).toLowerCase();
    if (!EXTENSIONES_VIGILADAS.has(ext)) return;

    await sincronizar(fichero);

    if (ext === '.js' || ext === '.mjs') {
        const res = await comprobarJS(fichero);
        if (!res.ok) {
            erroresJS.set(fichero, res.message);
            enviarSSE({ type: 'error', message: `${relative(RAIZ, fichero)}\n\n${res.message}` });
            console.log(`✗ Error de sintaxis en ${relative(RAIZ, fichero)}`);
            return;
        }
        erroresJS.delete(fichero);
        enviarSSE({ type: 'ok' });
    }
    enviarSSE({ type: 'reload' });
    console.log(`↻ ${relative(RAIZ, fichero)}`);
}

function alCambiar(fichero) {
    const prev = temporizadores.get(fichero);
    if (prev) clearTimeout(prev);
    temporizadores.set(fichero, setTimeout(() => {
        temporizadores.delete(fichero);
        procesarCambio(fichero).catch((e) => console.error('Error procesando cambio:', e.message));
    }, 180));
}

// ------------------------------------------------------------------
// Vigilancia de archivos
// ------------------------------------------------------------------
const watchers = [];

function vigilarDirectorio(dir, recursivo = false) {
    if (!existsSync(dir)) return;
    try {
        const w = watch(dir, { recursive: recursivo }, (evt, nombre) => {
            if (!nombre) return;
            const nombreStr = String(nombre);
            // Ignorar archivos temporales/ocultos.
            if (nombreStr.startsWith('.') || nombreStr.endsWith('~') || nombreStr.endsWith('.swp')) return;
            const fichero = join(dir, nombreStr);
            try {
                if (!statSync(fichero).isFile()) return;
            } catch { return; }
            alCambiar(fichero);
        });
        w.on('error', (e) => console.warn(`Watcher ${relative(RAIZ, dir)}: ${e.message}`));
        watchers.push(w);
    } catch (e) {
        console.warn(`No se pudo vigilar ${relative(RAIZ, dir)}: ${e.message}`);
    }
}

// Raíz: html, version.json, sw.js... (solo archivos directos)
vigilarDirectorio(RAIZ, false);
// Carpetas de desarrollo activas
vigilarDirectorio(join(RAIZ, 'js'), false);
vigilarDirectorio(join(RAIZ, 'css'), false);
// Iconos: vigilar el árbol completo (incluye iconos/pagos, etc.).
function vigilarArbol(dir) {
    if (!existsSync(dir)) return;
    vigilarDirectorio(dir, false);
    try {
        for (const entrada of readdirSync(dir, { withFileTypes: true })) {
            if (entrada.isDirectory()) vigilarArbol(join(dir, entrada.name));
        }
    } catch { /* si no se puede leer, se omite */ }
}
vigilarArbol(join(RAIZ, 'iconos'));

function cerrar() {
    for (const w of watchers) { try { w.close(); } catch { /* noop */ } }
    for (const res of clientesSSE) { try { res.end(); } catch { /* noop */ } }
    servidor.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 500);
}
process.on('SIGINT', cerrar);
process.on('SIGTERM', cerrar);
