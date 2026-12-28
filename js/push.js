// @ts-check
// js/push.js
// Push notifications vía FCM (Capacitor). La app es una WebView que carga
// contenido remoto, así que se habla con el plugin NATIVO a través del puente
// `window.Capacitor.Plugins.PushNotifications` (sin bundler).
// En navegador web (sin Capacitor) esto simplemente no hace nada.
import { apiRequest, ARTISTA_KEY } from './config.js?v=29a6813d18';
import { debugLog } from './utils.js?v=6fc6bda81b';

const TOKEN_KEY = 'fcm_token';

// ============================================
// SONIDO DE NOTIFICACIÓN (Web Audio API — sin archivos)
// ============================================
/** @type {AudioContext | null} */
let _audioCtx = null;

// Desbloquea el AudioContext con el primer gesto del usuario (requisito de Android)
function desbloquearAudio() {
    try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        const ctx = _audioCtx || (_audioCtx = new AC());
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch (e) { /* silencioso */ }
}
window.addEventListener('pointerdown', desbloquearAudio, { once: true });
window.addEventListener('touchend', desbloquearAudio, { once: true });

// "Ding" suave de dos tonos ascendentes (La5 → Re6), estilo notificación
function reproducirSonidoNotificacion() {
    try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        const ctx = _audioCtx || (_audioCtx = new AC());
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});

        const t0 = ctx.currentTime;
        const notas = [880, 1174.66]; // La5 → Re6

        notas.forEach((freq, i) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.value = freq;
            const inicio = t0 + i * 0.12;
            const duracion = 0.45;
            gain.gain.setValueAtTime(0.0001, inicio);
            gain.gain.exponentialRampToValueAtTime(0.22, inicio + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, inicio + duracion);
            osc.connect(gain).connect(ctx.destination);
            osc.start(inicio);
            osc.stop(inicio + duracion + 0.05);
        });
    } catch (e) { /* silencioso */ }
}

// ============================================
// DIAGNÓSTICO EN CONSOLA (ring buffer 100 eventos)
// ============================================
const _diag = [];
const MAX_DIAG = 100;

function diag(evento, detalle) {
    const entry = {
        ts: new Date().toISOString(),
        ev: evento,
        dt: typeof detalle === 'string' ? detalle : JSON.stringify(detalle, null, 0)
    };
    _diag.push(entry);
    if (_diag.length > MAX_DIAG) _diag.shift();
    console.log('[PUSH:' + evento + ']', detalle);
}

// Exponer diagnóstico global: en consola escribir __diagnosticoPush()
window.__diagnosticoPush = function () {
    console.group('📋 Diagnóstico Push (' + _diag.length + ' eventos)');
    const ct = _diag.length;
    for (let i = 0; i < ct; i++) {
        const e = _diag[i];
        console.log(e.ts + ' [' + e.ev + ']', e.dt);
    }
    console.groupEnd();
    // Resumen rápido
    const token = localStorage.getItem(TOKEN_KEY);
    const capObj = window.Capacitor;

    const cap = !!capObj;
    const push = cap && !!(capObj.Plugins && capObj.Plugins.PushNotifications);
    console.log('📊 RESUMEN:', {
        capacitor: cap,
        pushPlugin: push,
        tokenGuardado: token ? (token.slice(0, 10) + '…' + token.slice(-8)) : null,
        canalActivo: window._canalChatActivo || null,
        eventos: ct
    });
    return { capacitor: cap, pushPlugin: push, token: token || null, eventos: ct, detalle: _diag };
};

// ============================================
// PUSH WEB (navegador) — VAPID + Service Worker
// ============================================
// Suscribe el navegador a notificaciones web. Requiere:
//  - backend con claves VAPID (GET /api/push/web/claves)
//  - Service Worker registrado (js/pwa.js)
// Si algo falla se ignora: el push nativo (Capacitor) sigue siendo el camino
// principal en Android.
function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
    return outputArray;
}

function setupWebPush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        debugLog.log('Web push no disponible en este navegador');
        return;
    }
    if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;

    // Al cerrar sesión → desuscribir y borrar del backend
    document.addEventListener('userLogout', () => {
        navigator.serviceWorker.getRegistration().then(reg => {
            if (!reg) return;
            reg.pushManager.getSubscription().then(sub => {
                if (!sub) return;
                apiRequest('/api/push/web/suscribir', {
                    method: 'DELETE',
                    body: JSON.stringify({ endpoint: sub.endpoint })
                }).catch(() => {});
                sub.unsubscribe().catch(() => {});
            });
        }).catch(() => {});
    });

    // Solo con sesión activa (el login redirige a index.html, así que al
    // cargar la página ya hay sesión si el usuario está logueado)
    if (!localStorage.getItem(ARTISTA_KEY)) return;

    (async () => {
        try {
            const res = await apiRequest('/api/push/web/claves');
            if (!res || !res.success || !res.publicKey) {
                debugLog.log('Web push: backend sin claves VAPID — omitido');
                return;
            }
            const reg = await navigator.serviceWorker.ready;
            let sub = await reg.pushManager.getSubscription();
            if (!sub) {
                sub = await reg.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: urlBase64ToUint8Array(res.publicKey)
                });
            }
            const subJson = sub.toJSON();
            const saved = await apiRequest('/api/push/web/suscribir', {
                method: 'POST',
                body: JSON.stringify({ endpoint: subJson.endpoint, keys: subJson.keys })
            });
            debugLog.log('Web push suscripción ' + (saved && saved.success ? 'registrada ✓' : 'falló'));
        } catch (e) {
            debugLog.warn('Web push: error al suscribir:', e);
        }
    })();
}

export function setupPush() {
    diag('init', 'setupPush() llamado');

    const Cap = window.Capacitor;
    diag('capacitor', {
        existe: !!Cap,
        isNative: !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform()),
        pluginsDisponibles: Cap && Cap.Plugins ? Object.keys(Cap.Plugins) : []
    });

    const Push = (Cap && Cap.Plugins && Cap.Plugins.PushNotifications) || null;
    if (!Push) {
        diag('abort', 'PushNotifications NO disponible — ¿navegador? ¿plugin no instalado?');
        // Navegador web: push vía Service Worker + VAPID (silencioso si no aplica)
        setupWebPush();
        return;
    }
    diag('plugin', 'PushNotifications plugin encontrado ✓');

    // Al cerrar sesión, desvincular el token del dispositivo
    document.addEventListener('userLogout', () => {
        const token = localStorage.getItem(TOKEN_KEY);
        diag('logout', 'Eliminando token: ' + (token ? token.slice(0, 10) + '…' : 'sin token'));
        if (!token) return;
        localStorage.removeItem(TOKEN_KEY);
        apiRequest('/api/push/registrar-token', {
            method: 'DELETE',
            body: JSON.stringify({ token })
        }).catch(() => { /* silencioso */ });
    });

    // ⚠️ Adjuntar TODOS los listeners ANTES de register(): si el evento
    // 'registration' dispara antes de adjuntarlo, el token NUNCA se registra
    // y el push falla en silencio (el backend no encuentra tokens).
    Push.addListener('registration', (data) => {
        const tokenPreview = data && data.value
            ? data.value.slice(0, 10) + '…' + data.value.slice(-8)
            : 'sin valor';
        diag('registration', 'Token FCM generado: ' + tokenPreview);
        if (data && data.value) registrarToken(data.value);
        else diag('registrationError', 'data.value vacío o nulo');
    });
    Push.addListener('registrationError', (err) => {
        diag('registrationError', 'Error al registrar con FCM: ' + JSON.stringify(err));
        debugLog.error('FCM registro:', err);
    });

    // App en primer plano: el sistema NO muestra la notificación sola.
    // Para chat mostramos un banner personalizado (con avatar); para
    // like/comment programamos una notificación local para que suene.
    Push.addListener('pushNotificationReceived', (n) => {
        diag('received', {
            title: (n && n.title) || '(sin título)',
            body: (n && n.body) ? (n.body).slice(0, 80) : '(sin cuerpo)',
            tipo: (n && n.data && n.data.tipo) || '(sin tipo)',
            canal: (n && n.data && n.data.canal) || undefined,
            canalActivo: window._canalChatActivo || null,
            dataKeys: n && n.data ? Object.keys(n.data) : []
        });

        const d = (n && n.data) || {};
        // En mensajes chat data-only, title/body vienen dentro de data
        const tituloNotif = (n && n.title) || d.title || 'Nuevo mensaje';
        const cuerpoNotif = (n && n.body) || d.body || '';
        if (d.tipo === 'chat') {
            // Si ya estás viendo esa conversación, el polling la muestra:
            // no hace falta banner. (En segundo plano el sistema notifica.)
            if (d.canal && window._canalChatActivo === d.canal) {
                diag('suppressed', 'Chat activo — banner suprimido (canal=' + d.canal + ')');
                return;
            }
            diag('banner', 'Mostrando banner chat: ' + (d.otro_nombre || '?') + ' — ' + cuerpoNotif.slice(0, 60));
            // En segundo plano/cerrada, el sistema muestra la notificación
            // estilo chat (MessagingStyle). En primer plano, banner + sonido.
            reproducirSonidoNotificacion();
            mostrarBannerChat(d, tituloNotif, cuerpoNotif);
            return;
        }
        if (tituloNotif || cuerpoNotif) {
            diag('localNotif', 'Programando notificación local para sonido');
            Push.schedule({
                notifications: [{
                    id: Math.floor(Date.now() / 1000) % 2147483647,
                    title: tituloNotif,
                    body: cuerpoNotif,
                    channelId: d.tipo === 'comcon' ? 'default' : 'chat',
                    data: n.data || {}
                }]
            }).catch((e) => diag('localNotifError', e.message || String(e)));
        }
        if (d.tipo === 'comcon') {
            if (typeof window.refrescarNotificaciones === 'function') window.refrescarNotificaciones();
            const cid = Number(d.comconId || 0);
            diag('comcon', 'Push de Comcons en primer plano id=' + cid + ' estado=' + (d.estado || ''));
            if (cid) {
                window.dispatchEvent(new CustomEvent('comcon-notificacion', {
                    detail: { id: cid, estado: d.estado || '', titulo: tituloNotif, cuerpo: cuerpoNotif }
                }));
            }
            return;
        }
        diag('manejar', 'Llamando manejarPush con tipo=' + (d.tipo || 'sin tipo'));
        manejarPush(d);
    });

    // El usuario tocó la notificación (app en segundo plano/cerrada)
    Push.addListener('pushNotificationActionPerformed', (n) => {
        const data = n && n.notification && n.notification.data;
        diag('actionPerformed', {
            actionId: (n && n.actionId) || '?',
            tieneNotification: !!(n && n.notification),
            tieneData: !!data,
            tipo: (data && data.tipo) || '(sin tipo)',
            canal: (data && data.canal) || undefined
        });
        if (!data) {
            diag('actionPerformed', '⚠️ n.notification.data es undefined — posible pérdida de datos');
            // Intentar n.data como fallback (algunas versiones lo ponen ahí)
            if (n && n.data) {
                diag('actionPerformed', 'Intentando fallback n.data: ' + JSON.stringify(n.data));
                manejarPush(n.data);
                return;
            }
        }
        manejarPush(data);
    });

    // Pedir permiso y registrar (los listeners ya están arriba, sin carrera)
    diag('permRequest', 'Solicitando permisos de notificación…');
    Push.requestPermissions()
        .then((perm) => {
            diag('permResult', {
                receive: !!(perm && perm.receive),
                permisoCompleto: JSON.stringify(perm)
            });
            if (!perm || !perm.receive) {
                diag('permDenied', '⚠️ Permiso de notificaciones DENEGADO — no se registrará para push');
                return;
            }
            // Canales de notificación (Android)
            if (Push.createChannel) {
                // Canal dedicado de chat: sonido + vibración + luz de acento.
                // Se usa para las notificaciones externas (app cerrada/segundo plano)
                // y es configurable por el usuario en Ajustes → Notificaciones.
                diag('channel', 'Creando canal "chat"…');
                Push.createChannel({
                    id: 'chat',
                    name: 'Mensajes de chat',
                    description: 'Sonido y vibración al recibir mensajes',
                    importance: 4,
                    visibility: 1,
                    sound: 'default',
                    vibration: true,
                    lights: true,
                    lightColor: '#C0392B'
                }).then(() => diag('channel', 'Canal "chat" creado OK'))
                  .catch((e) => diag('channelError', e.message || String(e)));
                // Canal genérico para las locales en primer plano (like/comment)
                Push.createChannel({
                    id: 'default',
                    name: 'Notificaciones',
                    importance: 4,
                    visibility: 1
                }).then(() => diag('channel', 'Canal "default" creado OK'))
                  .catch((e) => diag('channelError', e.message || String(e)));
            }
            diag('register', 'Llamando Push.register()…');
            return Push.register();
        })
        .then(() => {
            diag('register', 'Push.register() completado — esperando evento registration…');
        })
        .catch((e) => {
            diag('setupError', 'Error en setup: ' + (e && (e.message || String(e))));
            debugLog.error('push setup:', e);
        });
}

async function registrarToken(token) {
    if (!token) {
        diag('tokenSave', 'ERROR: token vacío, no se registra');
        return;
    }
    const preview = token.slice(0, 10) + '…' + token.slice(-8);
    diag('tokenSave', 'Guardando token en backend: ' + preview);
    localStorage.setItem(TOKEN_KEY, token);
    try {
        const resp = await apiRequest('/api/push/registrar-token', {
            method: 'POST',
            body: JSON.stringify({ token, plataforma: 'android' })
        });
        diag('tokenSave', 'Backend respondió OK: ' + JSON.stringify(resp));
    } catch (e) {
        // En un catch el error es "desconocido": se comprueba antes de leer .message.
        const err = /** @type {{ message?: string }} */ (e);
        diag('tokenSaveError', 'Error al registrar token en backend: ' + (err && (err.message || String(err))));
        debugLog.error('registrar token push:', e);
    }
}

function manejarPush(d) {
    if (!d || !d.tipo) {
        diag('manejar', 'manejarPush ignorado: sin datos o sin tipo (d=' + JSON.stringify(d) + ')');
        return;
    }
    diag('manejar', 'Procesando push tipo=' + d.tipo + ' canal=' + (d.canal || 'N/A'));
    if (d.tipo === 'chat') {
        // El usuario tocó la notificación: abrir el chat en esa conversación
        window.dispatchEvent(new CustomEvent('chat-abrir-canal', {
            detail: { canal: d.canal, titulo: d.otro_nombre || 'Conversación' }
        }));
        diag('manejar', 'Evento chat-abrir-canal despachado');
    } else if (d.tipo === 'like' || d.tipo === 'comment') {
        // Refrescar el contador/badge de notificaciones in-app
        if (typeof window.refrescarNotificaciones === 'function') {
            window.refrescarNotificaciones();
            diag('manejar', 'Badge de notificaciones refrescado');
        }
    } else if (d.tipo === 'comcon') {
        if (typeof window.refrescarNotificaciones === 'function') {
            window.refrescarNotificaciones();
        }
        const cid = Number(d.comconId || 0);
        diag('manejar', 'Notificación Comcons tocada id=' + cid + ' estado=' + (d.estado || ''));
        if (cid) {
            if (typeof window.__comconAbrirDesdePush === 'function') {
                window.__comconAbrirDesdePush(cid, d.estado || '');
            } else {
                window.__comconPendiente = { id: cid, estado: d.estado || '' };
            }
        }
    }
}

// ============================================
// BANNER EN PRIMER PLANO (mensajes de chat)
// ============================================
/** @type {number | undefined} */
let bannerTimer;
let bannerCanal = null;
let bannerTitulo = null;
let bannerVisible = false;

function mostrarBannerChat(d, titulo, cuerpo) {
    bannerCanal = d.canal || null;
    bannerTitulo = d.otro_nombre || 'Conversación';

    let banner = document.getElementById('chat-push-banner');
    if (!banner) {
        banner = document.createElement('div');
        banner.id = 'chat-push-banner';
        banner.style.cssText = [
            'position:fixed', 'left:0', 'right:0', 'z-index:99999',
            'display:flex', 'align-items:center', 'gap:10px',
            'padding:12px 14px', 'background:#1a1a1a', 'color:#fff',
            'box-shadow:0 4px 16px rgba(0,0,0,.4)', 'cursor:pointer',
            'font-family:inherit', 'font-size:14px', 'line-height:1.3',
            'box-sizing:border-box', 'transform:translateY(-100%)',
            'transition:transform .25s ease'
        ].join(';');
        banner.addEventListener('click', () => {
            diag('bannerClick', 'Banner clickeado — abriendo chat canal=' + bannerCanal);
            ocultarBanner();
            if (bannerCanal) {
                window.dispatchEvent(new CustomEvent('chat-abrir-canal', {
                    detail: { canal: bannerCanal, titulo: bannerTitulo }
                }));
            }
        });
        document.body.appendChild(banner);
        posicionarBanner(); // debajo del header, respetando la barra de estado
    }

    // Contenido: avatar circular + título + cuerpo
    banner.innerHTML = '';
    const img = document.createElement('img');
    img.alt = '';
    img.style.cssText = 'width:42px;height:42px;border-radius:50%;object-fit:cover;flex-shrink:0;background:#333;';
    if (d.foto) img.src = d.foto;
    const txt = document.createElement('div');
    txt.style.cssText = 'flex:1;min-width:0;display:flex;flex-direction:column;gap:1px;';
    const t = document.createElement('strong');
    t.style.cssText = 'font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
    t.textContent = titulo;
    const b = document.createElement('div');
    b.style.cssText = 'font-size:13px;opacity:.85;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
    b.textContent = cuerpo;
    txt.appendChild(t);
    txt.appendChild(b);
    banner.appendChild(img);
    banner.appendChild(txt);

    requestAnimationFrame(() => {
        bannerVisible = true;
        banner.style.transform = 'translateY(0)';
    });
    if (bannerTimer) clearTimeout(bannerTimer);
    bannerTimer = setTimeout(ocultarBanner, 5000);
}

function ocultarBanner() {
    const banner = document.getElementById('chat-push-banner');
    if (!banner) return;
    bannerVisible = false;
    const top = parseFloat(banner.style.top) || 0;
    banner.style.transform = `translateY(calc(-100% - ${top}px))`;
}

// Posiciona el banner justo debajo del header de la app (respeta la barra de
// estado de Android y los distintos tamaños de header por breakpoint).
function posicionarBanner() {
    const banner = document.getElementById('chat-push-banner');
    if (!banner) return;
    const header = document.getElementById('main-header');
    const top = header ? header.getBoundingClientRect().bottom + 6 : 6;
    banner.style.top = Math.round(top) + 'px';
    if (!bannerVisible) {
        banner.style.transform = `translateY(calc(-100% - ${banner.style.top}))`;
    }
}
window.addEventListener('resize', posicionarBanner);
