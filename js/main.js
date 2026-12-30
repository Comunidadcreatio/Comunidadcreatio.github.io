// @ts-check
// js/main.js
// Orquestador principal de la aplicación Creatio.
// Coordina todos los módulos: autenticación, galería, panel, perfil,
// búsqueda, cuenta, tema, y gestiona eventos globales.
// v: ptr-fix-4 (ensurePTR explorar + snap instant + scrollSnapType none durante carga)
// test pill v1.0.259
// z-index toasts inline 2147483647
// comentarios drawer v1
// fix reply selector
// fix main send button event
// fix transitionend ghost close
// vistas con IntersectionObserver
// popover quien vio
// popover arriba del icono
// mejor manejo errores popover
// bump forzado v279

import { ARTISTA_KEY, API_BASE_URL, apiRequest, getAuthToken, cerrarSesionLocal } from './config.js?v=29a6813d18';
import { token, artistaActual, logout, updateLastActivity } from './auth.js?v=00ee6a34fb';
import { debugLog, renderText, safeImgUrl, cloudinaryUrl, srcsetCloudinary, desplazarA } from './utils.js?v=6fc6bda81b';
import {
    showSuccess, showError, showWarning, showInfo, showConfirm
} from './notificaciones.js?v=a2dfb905a6';

// --- Nuevos módulos extraídos ---
import { setupDarkModeToggle } from './theme.js?v=f024ca3802'; // v122
import {
    actualizarPerfilUI, subirFotoPerfilServidor, guardarFotoPerfil,
    refrescarPerfilDesdeServidor, mostrarResultadosBusqueda,
    verPerfilUsuario, setupPerfilInteracciones
} from './perfil.js?v=131ae8e65a';
import {
    mostrarPaginaBlanca, actualizarEstadoNavButtons,
    toggleGaleria, togglePanel, toggleMiCuenta, togglePerfil, toggleExplorar,
    mostrarExplorar, showPanelSubView, toggleProblogs,
    abrirMiCuentaDesdeIcono, abrirCrearDesdeIcono, volverDesdeIcono, cambiarSeccion
} from './galeria-ui.js?v=9c9e7cc80b';
import {
    setupFormChangeTracking,
    setupImagePreviews, limpiarFormularioCompleto,
    setupObraFormSubmit, setupFormAccordions, confirmarDescartarCambios,
    limpiarFormularioConConfirmacion
} from './panel-ui.js?v=d150a4b8a4';
import { cargarGaleria, mostrarGaleria } from './galeria.js?v=a037036b75';
import { setupProblogs, abrirProblogDesdeNotificacion, volverDesdeLectura } from './problogs.js?v=d110554b40';
import { setupComcons } from './comcons.js?v=9838c41e35';
import { setupChat, refrescarChatNoLeidos } from './chat.js?v=141771b170';
import { setupPush } from './push.js?v=7fee2710eb';
// cuenta.js se carga lazy (13 KB) — solo cuando el usuario abre Mi Cuenta
// busqueda.js se carga lazy (6 KB) — solo cuando el usuario usa el buscador

// ============================================
// ELEMENTOS DEL DOM (GLOBALES)
// ============================================
export function getGaleriaContainer() {
    return document.getElementById('galeria-container');
}
const tablaBody = document.getElementById('tabla-obras-body');

// Conteo de sesiones activas
let activeSessionsCount = 0;

// ============================================
// HEARTBEAT / ACTIVIDAD DEL USUARIO
// ============================================
let ultimaActividadUsuario = Date.now();
let usuarioLocalActivo = true;
let ultimoHeartbeatEnviado = 0;
const TIEMPO_INACTIVIDAD_MS = 5 * 60 * 1000;
const HEARTBEAT_INTERVAL_MS = 30 * 1000;

function registrarActividadLocal() {
    ultimaActividadUsuario = Date.now();
    usuarioLocalActivo = true;
    updateLastActivity();
    enviarHeartbeatSiEsNecesario();
}

export function verificarActividadLocal() {
    usuarioLocalActivo = (Date.now() - ultimaActividadUsuario) < TIEMPO_INACTIVIDAD_MS;
    return usuarioLocalActivo;
}

async function enviarHeartbeatSiEsNecesario() {
    const ahora = Date.now();
    if (!token || (ahora - ultimoHeartbeatEnviado) < HEARTBEAT_INTERVAL_MS) return;
    ultimoHeartbeatEnviado = ahora;
    try {
        await apiRequest('/api/artistas/heartbeat', { method: 'POST' });
    } catch (error) {
        debugLog.error('Error enviando heartbeat:', error);
    }
}

function iniciarSeguimientoActividad() {
    const eventos = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'click'];
    eventos.forEach(evento => {
        window.addEventListener(evento, registrarActividadLocal, { passive: true, capture: true });
    });

    setInterval(() => {
        verificarActividadLocal();
        if (usuarioLocalActivo) {
            enviarHeartbeatSiEsNecesario();
        }
        if (!document.getElementById('perfil-usuario')?.classList.contains('hidden')) {
            actualizarPerfilUI(verificarActividadLocal);
        }
        fetchActiveSessionsCount();
        fetchNotificacionesCount();
        refrescarChatNoLeidos(); // badges de chat (nav, círculos, sala global) también con el chat cerrado
        if (window.syncChatEntregas) window.syncChatEntregas(); // ✓✓ gris: marcar entregados en segundo plano
    }, 30000);
}

// ============================================
// POLLING DE NOTIFICACIONES (BADGE CAMPANA)
// ============================================
// Aviso en primer plano cuando un push web llega con la app abierta.
if ('serviceWorker' in navigator && navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener('message', (ev) => {
        const msg = ev && ev.data;
        if (!msg || msg.type !== 'push-notificacion') return;
        const payload = msg.payload || {};
        const d = payload.data || {};
        if (d.tipo !== 'comcon') return;
        const id = Number(d.comconId || 0);
        if (!id) return;
        if (typeof window.refrescarNotificaciones === 'function') window.refrescarNotificaciones();
        window.dispatchEvent(new CustomEvent('comcon-notificacion', {
            detail: { id, estado: d.estado || '', titulo: payload.title || '', cuerpo: payload.body || '' }
        }));
    });
}

async function fetchNotificacionesCount() {
    try {
        const data = await apiRequest('/api/artistas/notificaciones/no-leidas');
        const badge = document.getElementById('notif-badge');
        if (!badge) return;
        const count = data.no_leidas || 0;
        if (count > 0) {
            badge.textContent = count > 99 ? '99+' : count;
            badge.classList.remove('hidden');
            if (count > parseInt(badge.dataset.last || '0')) {
                badge.classList.add('pulse');
                setTimeout(() => badge.classList.remove('pulse'), 400);
            }
            badge.dataset.last = count;
        } else {
            badge.classList.add('hidden');
            badge.dataset.last = '0';
        }
    } catch (e) {
        // Silencioso — el badge no es crítico
    }
}
// Expuesto para que js/push.js pueda refrescar el badge al recibir un push
window.refrescarNotificaciones = fetchNotificacionesCount;

async function cargarNotificaciones() {
    const list = document.getElementById('notif-list');
    const empty = document.getElementById('notif-empty');
    if (!list || !empty) return;
    try {
        const data = await apiRequest('/api/artistas/notificaciones');
        if (!data || !data.notificaciones || data.notificaciones.length === 0) {
            list.innerHTML = '';
            empty.style.display = 'block';
            return;
        }
        empty.style.display = 'none';
        const iconos = { like: '❤️', comment: '💬', view: '👁', follow: '👤', mention: '📢', comcon: '🏆' };
        list.innerHTML = data.notificaciones.map(n => {
            const avatarHTML = n.actor_foto
                ? `<div class="notif-avatar-wrap"><img src="${safeImgUrl(cloudinaryUrl(n.actor_foto, 96))}" srcset="${srcsetCloudinary(n.actor_foto, [48, 96, 144])}" sizes="44px" decoding="async" loading="lazy" class="notif-avatar" alt="${renderText(n.actor_nombre)}"><span class="notif-avatar-badge">${iconos[n.tipo] || '🔔'}</span></div>`
                : `<div class="notif-avatar-wrap notif-avatar-default"><span class="notif-avatar-initial">${(n.actor_nombre || '?')[0].toUpperCase()}</span><span class="notif-avatar-badge">${iconos[n.tipo] || '🔔'}</span></div>`;
            return `<div class="notif-item${n.leida ? ' leida' : ''}" data-id="${n.id}" data-obra="${n.obra_id || ''}" data-problog="${n.problog_id || ''}" data-comcon="${n.comcon_id || ''}">
                ${avatarHTML}
                <div class="notif-body">
                    <div class="notif-mensaje">${renderText(n.mensaje)}</div>
                    <div class="notif-tiempo">${timeAgo(n.created_at)}</div>
                </div>
            </div>`;
        }).join('');

        // Click en notificación → redirige al cavent en la galería
        list.querySelectorAll('.notif-item').forEach(item => {
            item.addEventListener('click', async () => {
                // Pago de Comcons verificado/rechazado -> lleva a Comcons y abre el estado.
                const comconId = /** @type {HTMLElement} */ (item).dataset.comcon;
                if (comconId) {
                    /** @type {HTMLElement} */ (document.getElementById('notif-dropdown')).classList.add('hidden');
                    window.dispatchEvent(new CustomEvent('comcon-abrir', { detail: { id: Number(comconId), estado: '' } }));
                    return;
                }
                // Comentario en una publicación -> se abre su lectura.
                const problogId = /** @type {HTMLElement} */ (item).dataset.problog;
                if (problogId) {
                    /** @type {HTMLElement} */ (document.getElementById('notif-dropdown')).classList.add('hidden');
                    abrirProblogDesdeNotificacion(problogId);
                    return;
                }
                const obraId = /** @type {HTMLElement} */ (item).dataset.obra;
                if (obraId) {
                    /** @type {HTMLElement} */ (document.getElementById('notif-dropdown')).classList.add('hidden');
                    // Mostrar galería
                    const galeriaUI = await import('./galeria-ui.js?v=9c9e7cc80b');
                    const galeriaContainer = document.getElementById('galeria-container');
                    if (galeriaContainer) {
                        await galeriaUI.toggleGaleria(galeriaContainer);
                    }
                    // Esperar a que las cards se rendericen y hacer scroll
                    const intentarScroll = (intentos = 0) => {
                        const card = document.querySelector(`.obra-card[data-obra-id="${obraId}"]`);
                        if (card) {
                            desplazarA(card, { block: 'center' });
                        } else if (intentos < 10) {
                            setTimeout(() => intentarScroll(intentos + 1), 300);
                        }
                    };
                    setTimeout(() => intentarScroll(), 500);
                }
            });
        });
    } catch (e) {
        list.innerHTML = '';
        empty.textContent = 'Error al cargar notificaciones';
        empty.style.display = 'block';
    }
}

function timeAgo(dateStr) {
    const now = Date.now();
    const then = new Date(dateStr).getTime();
    const diff = Math.floor((now - then) / 1000);
    if (diff < 60) return 'Ahora';
    if (diff < 3600) return `Hace ${Math.floor(diff / 60)} min`;
    if (diff < 86400) return `Hace ${Math.floor(diff / 3600)} h`;
    return `Hace ${Math.floor(diff / 86400)} d`;
}

// ============================================
// MANEJO DE SESIONES (CERRAR TODAS)
// ============================================
async function fetchActiveSessionsCount() {
    if (!token) return;
    try {
        const res = await apiRequest('/api/artistas/sesiones-activas');
        if (res && res.success) {
            activeSessionsCount = res.count;
            updateCerrarTodasSesionesButtonState();
        } else if (res && res.error) {
            debugLog.warn("No se pudo obtener conteo de sesiones:", res.error);
        }
    } catch (error) {
        debugLog.error("Error al obtener número de sesiones:", error);
    }
}

function updateCerrarTodasSesionesButtonState() {
    const isEnabled = activeSessionsCount >= 2;

    // Solo queda un boton: el de "Mi Cuenta". Los de los paneles flotantes del sidebar
    // desaparecieron con el boton que los abria. (2026-10-18)
    const allButtons = [
        document.getElementById('btn-cerrar-todas-sesiones')
    ];

    allButtons.forEach(btn => {
        if (!btn) return;
        if (isEnabled) {
            btn.classList.remove('disabled');
            btn.classList.add('enabled');
        } else {
            btn.classList.add('disabled');
            btn.classList.remove('enabled');
        }
    });
}

async function closeAllSessions() {
    if (activeSessionsCount < 2) {
        showInfo("No hay otras sesiones activas. Solo tienes la sesión actual.");
        return;
    }
    if (await showConfirm("⚠️ ¿Estás seguro de que quieres cerrar la sesión en todos los dispositivos?\n\nEsta acción cerrará tu sesión actual.")) {
        let redirect = false;
        try {
            const res = await apiRequest('/api/artistas/cerrar-todas-sesiones', { method: 'POST' });
            if (res && res.success) {
                showSuccess("Todas las sesiones han sido cerradas correctamente.");
                redirect = true;
            } else {
                showError((res.error || "Error inesperado."));
            }
        } catch (error) {
            debugLog.error("Error al cerrar todas las sesiones:", error);
            showError("Error de conexión. Cerrando sesión local por seguridad.");
            redirect = true;
        }
        if (redirect) {
            localStorage.removeItem(ARTISTA_KEY);
            window.location.href = '/';
        }
    }
}
// Exponer para cuenta.js (lazy-loaded, no puede importar)
window.closeAllSessions = closeAllSessions;

// ============================================
// SESIONES (cerrar sesion y cerrar demas sesiones)
// ============================================
// ============================================
// VERIFICAR SESIÓN EN BACKEND
// ============================================
async function verificarSesionBackend() {
    if (!token) return false;
    try {
        // Usamos heartbeat (endpoint ligero) con fetch directo para evitar
        // el 401 handler de apiRequest que dispara efectos secundarios.
        // Un error de red NO debe confundirse con sesión expirada.
        const authToken = getAuthToken();
        const res = await fetch(`${API_BASE_URL}/api/artistas/heartbeat`, {
            method: 'POST',
            credentials: 'include',
            headers: authToken ? { Authorization: 'Bearer ' + authToken } : {}
        });
        // Solo 401/403 indica sesión realmente expirada
        if (res.status === 401 || res.status === 403) return false;
        return res.ok;
    } catch (error) {
        // Error de red: asumimos sesión válida (no redirigir por un transient network error)
        debugLog.warn('verificarSesionBackend: no se pudo contactar el backend, asumiendo sesión válida');
        return true;
    }
}

// ============================================
// CONFIGURACIÓN DE EVENTOS (ORQUESTADOR)
// ============================================
function setupEvents() {


    // ----- Buscador de usuarios en tiempo real (lazy: 6 KB) -----
    // La lupa (nav) abre el buscador debajo del header y muestra Explorar.
    import('./busqueda.js?v=680defbd66').then(m => {
        m.setupBuscador(
            (userId) => verPerfilUsuario(userId, verificarActividadLocal, actualizarEstadoNavButtons),
            (usuarios) => mostrarResultadosBusqueda(usuarios, (userId) => verPerfilUsuario(userId, verificarActividadLocal, actualizarEstadoNavButtons)),
            () => mostrarExplorar()
        );
    });

    // ----- Botón de configuración (hamburguesa): abre Mi Cuenta directo -----
    // Si Mi Cuenta ya está abierta, el icono es una flecha de volver.
    const configBtn = document.getElementById('btn-configuracion');
    if (configBtn) {
        configBtn.addEventListener('click', () => {
            const miCuenta = document.getElementById('mi-cuenta');
            updateCerrarTodasSesionesButtonState();
            if (miCuenta && !miCuenta.classList.contains('hidden')) {
                volverDesdeIcono(); // flecha: volver al perfil
            } else {
                abrirMiCuentaDesdeIcono();
            }
        });
    }

    // ----- Modo oscuro -----
    setupDarkModeToggle();

    // ----- Notificaciones: click en campana abre/cierra panel -----
    const notifBtn = document.getElementById('btn-notificaciones');
    const notifDropdown = document.getElementById('notif-dropdown');
    if (notifBtn && notifDropdown) {
        notifBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (notifDropdown.classList.contains('hidden')) {
                notifDropdown.classList.remove('hidden');
                cargarNotificaciones();
                // Marcar como leídas
                apiRequest('/api/artistas/notificaciones/leidas', { method: 'PUT', body: JSON.stringify({}) }).catch(()=>{});
                // Ocultar badge
                const badge = document.getElementById('notif-badge');
                if (badge) { badge.classList.add('hidden'); badge.dataset.last = '0'; }
            } else {
                notifDropdown.classList.add('hidden');
            }
        });
        document.addEventListener('click', (e) => {
            if (e.target instanceof Node && !notifDropdown.contains(e.target) && e.target !== notifBtn && !notifBtn.contains(e.target)) {
                notifDropdown.classList.add('hidden');
            }
        });
        // Botón cerrar dentro del panel
        const notifClose = document.getElementById('notif-close');
        if (notifClose) {
            notifClose.addEventListener('click', () => notifDropdown.classList.add('hidden'));
        }
    }

    // ----- Botones de navegación de la barra inferior -----
    // Cavents abre directamente la galería (Global Cavents); ya no hay popover.
    const btnCaventsHub = document.getElementById('btn-cavents-hub');
    if (btnCaventsHub) {
        btnCaventsHub.addEventListener('click', () => {
            toggleGaleria(getGaleriaContainer());
        });
    }

    // ----- Botón Problogs del nav: abre/cierra la sección Problogs -----
    // Antes esto vivía en un icono del header (#btn-problogs) que alternaba con
    // Cavents; ese icono se quitó y la sección tiene su propio botón en el nav.
    const btnProblogsNav = document.getElementById('btn-problogs-nav');
    if (btnProblogsNav) {
        btnProblogsNav.addEventListener('click', () => {
            toggleProblogs();
        });
    }

    // ----- Botones Comcons y Web del nav (iconos nuevos, a la derecha) -----
    // Comcons: sección de concursos (de momento, «próximamente»).
    // Web: sección «Sobre Creatio» con la información de la app.
    const btnComconsNav = document.getElementById('btn-comcons-nav');
    if (btnComconsNav) {
        btnComconsNav.addEventListener('click', () => { cambiarSeccion('comcons'); });
    }
    const btnWebNav = document.getElementById('btn-web-nav');
    if (btnWebNav) {
        btnWebNav.addEventListener('click', () => { cambiarSeccion('sobre-creatio'); });
    }

    // ----- Icono de volver (header): cierra la lectura de un problog -----
    // Vive junto a la campana y solo se ve mientras hay una publicación abierta
    // (lo muestra/oculta problogs.js al abrir y cerrar la lectura).
    const btnProblogVolver = document.getElementById('btn-problog-volver');
    if (btnProblogVolver) {
        btnProblogVolver.addEventListener('click', () => {
            volverDesdeLectura();
        });
    }

    // ----- Botón "+" (header): abre Crear Cavent; si ya está abierto, es flecha -----
    const btnCrear = document.getElementById('btn-crear-cavent');
    if (btnCrear) {
        btnCrear.addEventListener('click', async () => {
            const panel = document.getElementById('panel-artista');
            if (panel && !panel.classList.contains('hidden')) {
                volverDesdeIcono(); // flecha: volver a la galería
                return;
            }
            // El "+" empieza una obra NUEVA. Si el formulario conservaba los datos
            // (y el id) de una obra que se estaba editando o duplicando, guardar
            // actualizaría ESA obra sin querer: se avisa si hay cambios sin
            // guardar y se limpia el formulario antes de abrir el panel.
            const descartar = await confirmarDescartarCambios();
            if (descartar) limpiarFormularioCompleto(true);
            abrirCrearDesdeIcono();
        });
    }

    // ----- Abrir obra desde perfil (global) -----
    window.abrirObraDesdePerfil = (obraId) => {
        const galeria = document.getElementById('galeria-publica');
        const gc = document.getElementById('galeria-container');
        if (!galeria || !gc) return;

        // Si la galería ya está visible, solo recargar y hacer scroll
        if (!galeria.classList.contains('hidden')) {
            gc.classList.remove('modo-grid');
            cargarGaleria(gc).then(obras => {
                mostrarGaleria(obras, gc, null, (artistaId) => {
                    import('./galeria-ui.js?v=9c9e7cc80b').then(m => m.verPerfilArtistaDesdeGaleria(artistaId));
                });
                setTimeout(() => {
                    const target = gc.querySelector(`.obra-card[data-obra-id="${obraId}"]`);
                    if (target) gc.scrollTop = /** @type {HTMLElement} */ (target).offsetTop;
                }, 400);
            });
            actualizarEstadoNavButtons();
            return;
        }

        // Ocultar perfil y mostrar galería con transición
        const perfilUsuario = document.getElementById('perfil-usuario');
        if (perfilUsuario) perfilUsuario.classList.add('hidden');
        mostrarPaginaBlanca();
        toggleGaleria(gc);
        // Esperar a que la galería cargue y hacer scroll a la obra
        const checkInterval = setInterval(() => {
            const target = gc.querySelector(`.obra-card[data-obra-id="${obraId}"]`);
            if (target) {
                clearInterval(checkInterval);
                gc.scrollTop = /** @type {HTMLElement} */ (target).offsetTop;
            }
        }, 100);
        // Safety: dejar de buscar después de 5 segundos
        setTimeout(() => clearInterval(checkInterval), 5000);
    };

    // ----- Sección de perfil -----
    setupPerfilInteracciones(togglePerfil);
    setupChat();
    setupPush();

    // ----- Cambiar foto de perfil -----
    const inputFotoPerfil = /** @type {HTMLInputElement | null} */ (document.getElementById('input-foto-perfil'));
    if (inputFotoPerfil) {
        inputFotoPerfil.addEventListener('change', function() {
            const file = inputFotoPerfil.files ? inputFotoPerfil.files[0] : null;
            inputFotoPerfil.value = '';
            if (!file) return;

            const reader = new FileReader();
            reader.onload = (e) => {
                ['perfil-avatar-mini', 'perfil-avatar-seccion', 'perfil-avatar-preview'].forEach(id => {
                    const img = /** @type {HTMLImageElement | null} */ (document.getElementById(id));
                    // En el load de un FileReader el target ES el lector, y result puede venir null.
                    if (img) img.src = String(/** @type {FileReader} */ (e.target).result || '');
                });
            };
            reader.readAsDataURL(file);

            showInfo('Subiendo foto de perfil...');
            subirFotoPerfilServidor(file).then((res) => {
                if (res && res.success && res.foto_perfil) {
                    guardarFotoPerfil(res.foto_perfil);
                    actualizarPerfilUI(verificarActividadLocal);
                    showSuccess('Foto de perfil actualizada.');
                } else {
                    const msg = (res && res.error) ? res.error : 'No se pudo guardar la foto en el servidor.';
                    showError(msg);
                    actualizarPerfilUI(verificarActividadLocal);
                }
            }).catch(() => {
                showError('Error de conexión al subir la foto de perfil.');
                actualizarPerfilUI(verificarActividadLocal);
            });
        });
    }

    // ----- Formulario de obra (submit) -----
    setupObraFormSubmit();

    // ----- Limpiar campos -----
    // El "Limpiar campos" real vive en la barra de pasos (#obra-step-limpiar) y
    // se configura en panel-ui.js, con confirmación.
    const btnLimpiar = document.getElementById('btn-limpiar-campos');
    if (btnLimpiar) {
        btnLimpiar.addEventListener('click', () => limpiarFormularioConConfirmacion());
    }

    // ----- Mi Cuenta (lazy: 13 KB) -----
    import('./cuenta.js?v=a59fe830af').then(m => m.setupMiCuenta());

    // ----- Cerrar modales -----
    document.querySelectorAll('.cerrar-modal').forEach(btn => {
        btn.addEventListener('click', function() {
            const modal = /** @type {HTMLElement} */ (btn).closest('.modal');
            if (modal) modal.classList.add('hidden');
        });
    });

    // ----- Tecla Escape -----
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            document.querySelectorAll('.modal:not(.hidden)').forEach(modal => {
                modal.classList.add('hidden');
            });
            const searchDropdown = document.getElementById('search-results-dropdown');
            if (searchDropdown) searchDropdown.classList.add('hidden');
        }
    });
}

// ============================================
// EVENTO GLOBAL: SESIÓN EXPIRADA (detectada por apiRequest en config.js)
// ============================================
document.addEventListener('userLogout', () => {
    // Limpiar localStorage y redirigir a login
    localStorage.removeItem(ARTISTA_KEY);
    localStorage.removeItem('app_version');
    window.location.href = 'auth.html';
});

// ============================================
// INICIALIZACIÓN
// ============================================
async function init() {
    const t0 = performance.now();

    const preloader = document.getElementById('preloader');
    let preloaderOcultado = false;
    const ocultarPreloader = () => {
        if (!preloaderOcultado && preloader) {
            preloaderOcultado = true;
            preloader.classList.add('hidden');
            const appContainer = document.querySelector('.app-container');
            if (appContainer) {
                appContainer.classList.add('visible');
            }
        }
    };

    const MAX_TIMEOUT = 15000;
    let timeoutId = setTimeout(ocultarPreloader, MAX_TIMEOUT);

    const MIN_DISPLAY_MS = 800;
    let minDisplayPassed = false;
    setTimeout(() => { minDisplayPassed = true; }, MIN_DISPLAY_MS);

    const sesionValida = await verificarSesionBackend();
    if (minDisplayPassed) {
        ocultarPreloader();
        clearTimeout(timeoutId);
    } else {
        const elapsed = performance.now() - t0;
        const remaining = MIN_DISPLAY_MS - elapsed;
        setTimeout(() => {
            ocultarPreloader();
            clearTimeout(timeoutId);
        }, Math.max(0, remaining));
    }

    if (!sesionValida) {
        // Si el usuario marcó "Recordarme", reanudar la sesión en silencio con
        // las credenciales guardadas (la sesión JWT pudo caducar al cerrar la app).
        const { intentarReanudarSesionRecordada } = await import('./biometric-login.js?v=6cec0c6549');
        const reanudada = await intentarReanudarSesionRecordada();
        if (!reanudada) {
            cerrarSesionLocal();
            window.location.href = 'auth.html';
            return;
        }
    }

    /** @type {HTMLElement} */ (document.getElementById('toggle-panel')).classList.remove('hidden');
    actualizarPerfilUI(verificarActividadLocal);
    mostrarPaginaBlanca();
    setupEvents();
    setupImagePreviews();
    setupFormChangeTracking();
    await fetchActiveSessionsCount();
    refrescarPerfilDesdeServidor();

    iniciarSeguimientoActividad();
    setupFormAccordions();
    setupProblogs();
    setupComcons();
}

init();

// ============================================
// DEEP LINK desde notificación web push: ?obra=ID
// Abre la galería y hace scroll al cavent indicado.
// ============================================
(function manejarDeepLinkObra() {
    const params = new URLSearchParams(window.location.search);
    const obraDeep = params.get('obra');
    if (!obraDeep) return;
    const abrir = async () => {
        try {
            const galeriaUI = await import('./galeria-ui.js?v=9c9e7cc80b');
            const galeriaContainer = document.getElementById('galeria-container');
            if (galeriaContainer) await galeriaUI.toggleGaleria(galeriaContainer);
            const intentarScroll = (intentos = 0) => {
                const card = document.querySelector('.obra-card[data-obra-id="' + obraDeep + '"]');
                if (card) desplazarA(card, { block: 'center' });
                else if (intentos < 10) setTimeout(() => intentarScroll(intentos + 1), 300);
            };
            setTimeout(() => intentarScroll(), 500);
        } catch (e) { /* silencioso */ }
    };
    // Esperar a que la app termine de cargar (las cards se pintan tras init)
    setTimeout(abrir, 800);
})();

// ============================================
// SLIDESHOW DE FONDO — cambia cada 8s (como auth.html)
// ============================================
(function rotarFondo() {
    const slides = document.querySelectorAll('.auth-bg-slide');
    if (slides.length < 2) return;
    let actual = 0;
    slides[0].classList.add('active');
    setInterval(() => {
        actual = (actual + 1) % slides.length;
        slides.forEach(s => s.classList.remove('active'));
        slides[actual].classList.add('active');
    }, 8000);
})();
