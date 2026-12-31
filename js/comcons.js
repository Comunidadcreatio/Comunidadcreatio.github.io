// js/comcons.js
// Sección Comcons (concursos): listado público, detalle, inscripción con pago
// manual (Pago Móvil / Binance) + subida de obra y panel de administración.
import { apiRequest, API_BASE_URL, getAuthToken, cerrarSesionLocal } from './config.js?v=29a6813d18';
import { artistaActual, esArtista } from './auth.js?v=00ee6a34fb';
import { debugLog, escapeHtml, cloudinaryUrl, safeImgUrl } from './utils.js?v=6fc6bda81b';
import { cambiarSeccion, encontrarSeccionActual, actualizarVisibilidadIconosHeader } from './galeria-ui.js?v=9c9e7cc80b';
import { showWarning, showError, showSuccess } from './notificaciones.js?v=a2dfb905a6';
import { initCustomSelect } from './custom-select.js?v=bdd3bf5b51';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const FILTROS = [
    ['todos', 'Todos'],
    ['abierto', 'Abiertos'],
    ['proximo', 'Próximos'],
    ['en_juicio', 'En juicio'],
    ['votacion', 'En votación'],
    ['finalizado', 'Finalizados']
];

let inicializado = false;
let vista = 'lista';            // 'lista' | 'detalle' | 'admin'
let concursoActualId = null;
let filtroFase = 'todos';
let adminPestana = 'concursos'; // 'concursos' | 'config'
let adminConcursoAbierto = null;
let adminFiltroConcursos = 'en_curso';
let adminConcursosCache = null;
let adminAviso = null;
let adminChequeado = false;
let adminEs = !!(artistaActual && artistaActual.es_admin);
// Dónde estaba el usuario antes de abrir el panel admin, para que la flecha
// de volver del header regrese exactamente ahí (sección + vista de Comcons).
let adminRetorno = null;
let preloaderTimer = null;
const DURACION_PRELOADER_COMCONS = 3000;

// Tasa oficial BCV (se consulta al backend, que la cachea y hace de proxy).
const TASA_FRONTEND_TTL_MS = 2 * 60 * 1000;
let tasaBcvCache = { valor: null, fuente: null, actualizado_en: null, cargadoEn: 0 };
let tasaBcvSolicitud = null;
let pagoModal = null;
let pagoModalKeyHandler = null;
let miInscripcionesPorComcon = {};
let concursosPublicosCache = {};
let estadoModal = null;
let estadoModalKeyHandler = null;

// ============================================
// UTILIDADES
// ============================================
function formatearUSD(centavos) {
    const valor = Number(centavos || 0) / 100;
    return '$' + valor.toFixed(2);
}

function formatearBolivares(valor) {
    return Number(valor || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const MESES_COMPLETOS = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'
];

function formatearFecha(valor) {
    if (!valor) return '—';
    const d = new Date(valor);
    if (isNaN(d.getTime())) return '—';
    // Fecha completa, sin abreviaturas: "27 de diciembre de 2026".
    return d.getDate() + ' de ' + MESES_COMPLETOS[d.getMonth()] + ' de ' + d.getFullYear();
}

function formatearFechaHora(valor) {
    if (!valor) return '—';
    const d = new Date(valor);
    if (isNaN(d.getTime())) return '—';
    return formatearFecha(d) + ' · ' + d.toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' });
}

function formatearFechaCorta(valor) {
    if (!valor) return '—';
    const d = new Date(valor);
    if (isNaN(d.getTime())) return '—';
    const mes = (MESES_COMPLETOS[d.getMonth()] || '').slice(0, 3).toLowerCase();
    return d.getDate() + ' ' + mes + ' ' + d.getFullYear();
}

function formatearHoraCorta(valor) {
    if (!valor) return '';
    const d = new Date(valor);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' });
}

async function cargarTasaBcv() {
    if (tasaBcvCache.valor && Date.now() - tasaBcvCache.cargadoEn < TASA_FRONTEND_TTL_MS) {
        return tasaBcvCache;
    }
    if (tasaBcvSolicitud) return tasaBcvSolicitud;
    tasaBcvSolicitud = apiRequest('/comcons/tasa-bcv')
        .then((res) => {
            if (res && res.success && Number(res.tasa) > 0) {
                tasaBcvCache = {
                    valor: Number(res.tasa),
                    fuente: res.fuente || null,
                    actualizado_en: res.actualizado_en || null,
                    cargadoEn: Date.now()
                };
            }
            return tasaBcvCache;
        })
        .catch(() => tasaBcvCache)
        .finally(() => { tasaBcvSolicitud = null; });
    return tasaBcvSolicitud;
}

function formatearPozoUSD(cents) {
    return '$' + (Math.max(0, Number(cents) || 0) / 100).toFixed(2);
}

function animarPozosTarjetas() {
    const sinMovimiento = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    $$('[data-comcons-pozo]').forEach((el) => {
        const finalCents = Math.max(0, parseInt(el.getAttribute('data-comcons-pozo'), 10) || 0);
        if (sinMovimiento || finalCents <= 0) {
            el.textContent = formatearPozoUSD(finalCents);
            return;
        }
        const duracion = 900;
        const inicio = performance.now();
        el.textContent = formatearPozoUSD(0);
        const tick = (ahora) => {
            const t = Math.min(1, (ahora - inicio) / duracion);
            const suave = 1 - Math.pow(1 - t, 3);
            el.textContent = formatearPozoUSD(Math.round(finalCents * suave));
            if (t < 1) requestAnimationFrame(tick);
            else el.textContent = formatearPozoUSD(finalCents);
        };
        requestAnimationFrame(tick);
    });
    $$('[data-comcons-preinscritos]').forEach((el) => {
        const final = Math.max(0, parseInt(el.getAttribute('data-comcons-preinscritos'), 10) || 0);
        const min = Math.max(0, parseInt(el.getAttribute('data-comcons-preinscritos-min'), 10) || 0);
        const pintar = (v) => { el.textContent = min > 0 ? (v + ' / ' + min) : String(v); };
        if (sinMovimiento || final <= 0) { pintar(final); return; }
        const duracion = 900;
        const inicio = performance.now();
        pintar(0);
        const tick = (ahora) => {
            const t = Math.min(1, (ahora - inicio) / duracion);
            const suave = 1 - Math.pow(1 - t, 3);
            pintar(Math.round(final * suave));
            if (t < 1) requestAnimationFrame(tick);
            else pintar(final);
        };
        requestAnimationFrame(tick);
    });
}

function aplicarTasaEnTarjetas() {
    if (!tasaBcvCache.valor) return;
    const tasa = tasaBcvCache.valor;
    const esManual = !!(tasaBcvCache.fuente && /manual/i.test(String(tasaBcvCache.fuente)));
    $$('[data-comcons-tasa]').forEach((el) => {
        const centavos = Number(el.getAttribute('data-comcons-tasa') || 0);
        if (!(centavos > 0)) { el.hidden = true; return; }
        const usd = centavos / 100;
        const usdTexto = Number.isInteger(usd) ? String(usd) : usd.toFixed(2);
        const bs = (usd * tasa).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        el.textContent = `${esManual ? 'Tasa referencial' : 'BCV'}: ${usdTexto}$ / ${bs} Bs`;
        el.title = 'Fuente: ' + (tasaBcvCache.fuente || 'BCV') +
            (tasaBcvCache.actualizado_en ? ' · ' + formatearFechaHora(tasaBcvCache.actualizado_en) : '');
        el.hidden = false;
    });
}

function aInputLocal(valor) {
    if (!valor) return '';
    const d = new Date(valor);
    if (isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
        'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function aISO(valor) {
    if (!valor) return null;
    const d = new Date(valor);
    if (isNaN(d.getTime())) return null;
    return d.toISOString();
}

function imgUrl(url, ancho = 600) {
    if (!url) return '';
    try { return cloudinaryUrl(safeImgUrl(url), ancho); } catch (e) { return safeImgUrl(url); }
}

function textoConSaltos(valor) {
    return escapeHtml(valor || '').replace(/\n/g, '<br>');
}

function faseEtiqueta(fase) {
    switch (fase) {
        case 'abierto': return 'Inscripciones abiertas';
        case 'proximo': return 'Próximamente';
        case 'en_espera': return 'En espera de mínimo';
        case 'en_juicio': return 'En juicio';
        case 'votacion': return 'Votación abierta';
        case 'en_deliberacion': return 'En deliberación';
        case 'finalizado': return 'Finalizado';
        case 'cancelado': return 'Cancelado';
        case 'borrador': return 'Borrador';
        default: return 'Concurso';
    }
}

function estadoInscripcionEtiqueta(estado) {
    switch (estado) {
        case 'pendiente_pago': return 'Pago en revisión';
        case 'pago_confirmado': return 'Pago confirmado · falta tu obra';
        case 'completa': return 'Participando';
        case 'rechazada': return 'Pago rechazado';
        case 'finalista': return 'Finalista';
        case 'ganadora': return 'Ganadora';
        case 'reembolsada': return 'Reembolsada';
        default: return estado || 'Sin estado';
    }
}

function iconoVerificacionPagoHTML() {
    return '<span class="comcons-verif-spinner" aria-hidden="true"></span>';
}

function estadoPagoCtaInfo(estado, pagoDisponible) {
    const svg = (inner) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
    const check = svg('<polyline points="20 6 9 17 4 12"></polyline>');
    switch (estado) {
        case 'pendiente_pago':
            return { texto: 'En verificación', sub: 'Revisando tu pago', clase: 'verificacion', icono: iconoVerificacionPagoHTML(), accion: 'estado' };
        case 'pago_confirmado':
            return {
                texto: 'Acceder al concurso',
                clase: 'confirmado',
                icono: svg('<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"></path><polyline points="10 17 15 12 10 7"></polyline><line x1="15" y1="12" x2="3" y2="12"></line>'),
                accion: 'acceder'
            };
        case 'completa':
            return { texto: 'Participando', clase: 'confirmado', icono: check, accion: 'estado' };
        case 'rechazada':
            if (pagoDisponible) {
                return {
                    texto: 'Reintentar pago',
                    clase: 'rechazado',
                    icono: svg('<path d="M3 12a9 9 0 1 0 3-6.7"></path><path d="M3 4v5h5"></path>'),
                    accion: 'estado'
                };
            }
            return { texto: 'Pago rechazado', clase: 'rechazado', icono: svg('<path d="M18 6 6 18"></path><path d="m6 6 12 12"></path>'), accion: 'estado' };
        case 'reembolsada':
            return { texto: 'Pago reembolsado', clase: 'reembolsado', icono: svg('<path d="M3 12a9 9 0 1 0 3-6.7"></path><path d="M3 4v5h5"></path>'), accion: 'estado' };
        case 'finalista':
            return { texto: 'Finalista', clase: 'confirmado', icono: svg('<path d="m12 3 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.2l5.9-.8z"></path>'), accion: 'estado' };
        case 'ganadora':
            return { texto: 'Ganadora', clase: 'ganadora', icono: svg('<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"></path><path d="M7 5H4v2a3 3 0 0 0 3 3M17 5h3v2a3 3 0 0 1-3 3"></path>'), accion: 'estado' };
        default:
            return { texto: estadoInscripcionEtiqueta(estado), clase: 'confirmado', icono: check, accion: 'estado' };
    }
}

function pagoEstadoEtiqueta(estado) {
    switch (estado) {
        case 'pendiente': return 'Pendiente';
        case 'verificado': return 'Verificado';
        case 'rechazado': return 'Rechazado';
        case 'reembolso_pendiente': return 'Reembolso pendiente';
        case 'reembolsado': return 'Reembolsado';
        default: return estado || '—';
    }
}

function htmlProgresoMinimo(comcon) {
    const min = Number(comcon.min_participantes || 0);
    if (min <= 0 || comcon.fase === 'cancelado') return '';
    const n = Number(comcon.preinscritos_count || 0);
    const pct = Math.min(100, Math.round((n / min) * 100));
    const alcanzado = !!comcon.minimo_alcanzado;
    const faltan = Number(comcon.faltan_participantes || Math.max(0, min - n));
    let texto;
    if (alcanzado) {
        texto = 'Mínimo alcanzado ✓' + (comcon.fase === 'proximo' ? ' · abre el ' + formatearFechaHora(comcon.fecha_apertura) : '');
    } else if (comcon.fase === 'en_espera') {
        texto = 'Concurso en espera de mínimo · faltan ' + faltan + ' participante' + (faltan === 1 ? '' : 's');
    } else {
        texto = 'Faltan ' + faltan + ' participante' + (faltan === 1 ? '' : 's') + ' para asegurar la apertura';
    }
    return `
        <div class="comcons-progreso">
            <div class="comcons-progreso-head">
                <span>Preinscritos: <strong>${n} / ${min}</strong></span>
                <span class="comcons-progreso-estado${alcanzado ? ' alcanzado' : ''}">${escapeHtml(texto)}</span>
            </div>
            <div class="comcons-progreso-barra" role="progressbar" aria-valuemin="0" aria-valuemax="${min}" aria-valuenow="${n}">
                <span style="width:${pct}%"></span>
            </div>
        </div>`;
}

function metodoEtiqueta(metodo) {
    if (metodo === 'pago_movil') return 'Pago Móvil';
    if (metodo === 'transferencia') return 'Transferencia bancaria';
    if (metodo === 'binance') return 'Binance';
    if (metodo === 'paypal') return 'PayPal';
    return String(metodo || '—');
}

function setMsg(el, tipo, texto) {
    if (!el) return;
    el.className = 'comcons-form-msg ' + (tipo || '');
    el.textContent = texto || '';
}

function alertaValidacionPago(mensaje, tipo) {
    // En móvil el teclado puede tapar el aviso inferior: lo cerramos antes de mostrar
    // la notificación para que siempre quede visible sobre el pie del checkout.
    const activo = document.activeElement;
    if (activo && typeof activo.blur === 'function' && activo !== document.body) {
        try { activo.blur(); } catch (e) { /* noop */ }
    }
    setTimeout(() => {
        if (tipo === 'error') showError(mensaje);
        else showWarning(mensaje);
    }, 130);
}

function mensajeError(err, fallback) {
    return (err && err.message) ? err.message : (fallback || 'Ocurrió un error. Intenta de nuevo.');
}

// ============================================
// PRELOADER DE LA SECCIÓN COMCONS (3 segundos)
// ============================================
function htmlPreloaderComcons() {
    return `
        <div class="comcons-preloader" role="status" aria-live="polite" aria-label="Cargando Comcons">
            <div class="comcons-preloader-icono" aria-hidden="true">
                <img src="iconos/Comcons.svg" alt="" class="comcons-preloader-icono-img">
                <span class="comcons-preloader-brillo"></span>
            </div>
            <div class="comcons-preloader-texto">Comcons</div>
            <div class="comcons-preloader-subtexto">Concursos de arte de la comunidad Creatio</div>
        </div>`;
}

function cancelarPreloaderComcons() {
    if (preloaderTimer) {
        clearTimeout(preloaderTimer);
        preloaderTimer = null;
    }
}

function ocultarTabsComcons() {
    const tabs = document.getElementById('comcons-tabs');
    if (tabs) tabs.classList.add('hidden');
}

function marcarModoCarruselComcons(activo) {
    const seccion = document.getElementById('comcons');
    if (seccion) seccion.classList.toggle('comcons-modo-lista', !!activo);
    // En modo lista el fondo ocupa todo: se quitan los rellenos de main/body
    // para que la tarjeta vaya de lado a lado y de las pestañas a la barra inferior.
    document.body.classList.toggle('comcons-modo-lista-activo', !!activo);
}

function posicionarIndicadorTabComcons(animar = true) {
    const tabs = document.getElementById('comcons-tabs');
    if (!tabs) return;
    const inner = tabs.querySelector('.comcons-tabs-inner');
    const activo = tabs.querySelector('.comcons-tab.activo');
    const indicador = tabs.querySelector('.comcons-tab-indicador');
    if (!inner || !activo || !indicador) return;
    const left = activo.offsetLeft;
    const width = activo.offsetWidth;
    if (!width) return;
    if (!animar) {
        indicador.style.transition = 'none';
        indicador.style.transform = `translateX(${left}px)`;
        indicador.style.width = width + 'px';
        indicador.style.opacity = '1';
        requestAnimationFrame(() => {
            if (indicador) indicador.style.transition = '';
        });
        return;
    }
    indicador.style.opacity = '1';
    indicador.style.transform = `translateX(${left}px)`;
    indicador.style.width = width + 'px';
}

function pintarTabsComcons() {
    const tabs = document.getElementById('comcons-tabs');
    if (!tabs) return;
    // Una sola fila de pestañas rectangulares, pegada debajo del header y
    // dividida por líneas simples; se resalta la activa con una línea inferior.
    tabs.innerHTML = '<div class="comcons-tabs-inner">' + FILTROS.map(([id, label]) =>
        `<button type="button" class="comcons-tab${filtroFase === id ? ' activo' : ''}" data-comcons-filtro="${id}"` +
        (id === 'abierto' ? ' title="Inscripciones abiertas"' : '') +
        ` aria-pressed="${filtroFase === id}">${label}</button>`
    ).join('') + '<span class="comcons-tab-indicador" aria-hidden="true"></span></div>';
    tabs.classList.remove('hidden');
    posicionarIndicadorTabComcons(false);
}

const ADMIN_TABS = [
    ['concursos', 'Concursos'],
    ['config', 'Configuración']
];

function pintarTabsAdmin() {
    const tabs = document.getElementById('comcons-tabs');
    if (!tabs) return;
    tabs.innerHTML = '<div class="comcons-tabs-inner comcons-tabs-admin">' + ADMIN_TABS.map(([id, label]) =>
        `<button type="button" class="comcons-tab${adminPestana === id ? ' activo' : ''}" data-admin-tab="${id}" aria-pressed="${adminPestana === id}">${label}</button>`
    ).join('') + '<span class="comcons-tab-indicador" aria-hidden="true"></span></div>';
    tabs.classList.remove('hidden');
    requestAnimationFrame(() => posicionarIndicadorTabComcons(false));
}

function mostrarPreloaderComcons() {
    cancelarPreloaderComcons();
    ocultarTabsComcons();
    marcarModoCarruselComcons(false);
    const cont = document.getElementById('comcons-vista');
    if (!cont) return;
    cont.innerHTML = htmlPreloaderComcons();
    // Forzar UN solo barrido del brillo desde JS (además del CSS). Así no se
    // repite aunque el WebView conserve en caché una hoja de estilos vieja con
    // la animación infinita: se anula su animación CSS y se ejecuta una sola
    // pasada con Web Animations API (con respaldo inline si no estuviera).
    const brillo = cont.querySelector('.comcons-preloader-brillo');
    if (brillo) {
        brillo.style.animation = 'comconsBrilloBarrido 2.8s cubic-bezier(0.4, 0, 0.2, 1) 0.1s 1 both';
        if (typeof brillo.animate === 'function') {
            try {
                brillo.style.animation = 'none';
                brillo.animate(
                    [{ backgroundPosition: '220% 0' }, { backgroundPosition: '-120% 0' }],
                    { duration: 2800, delay: 100, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', iterations: 1, fill: 'both' }
                );
            } catch (e) {
                brillo.style.animation = 'comconsBrilloBarrido 2.8s cubic-bezier(0.4, 0, 0.2, 1) 0.1s 1 both';
            }
        }
    }
    preloaderTimer = setTimeout(() => {
        preloaderTimer = null;
        const seccion = document.getElementById('comcons');
        if (seccion && !seccion.classList.contains('hidden')) {
            cargarSegunVista();
        }
    }, DURACION_PRELOADER_COMCONS);
}

// Fetch multipart (FormData) con el mismo manejo de sesión que apiRequest.
async function subirFormData(endpoint, formData) {
    let res;
    try {
        const authToken = getAuthToken();
        res = await fetch(API_BASE_URL + endpoint, {
            method: 'POST',
            credentials: 'include',
            headers: authToken ? { Authorization: 'Bearer ' + authToken } : {},
            body: formData
        });
    } catch (e) {
        throw new Error('Error de conexión. Intenta más tarde.');
    }
    if (res.status === 401) {
        cerrarSesionLocal();
        throw new Error('Sesión expirada. Inicia sesión nuevamente.');
    }
    let data = null;
    try { data = await res.json(); } catch (e) { /* respuesta no JSON */ }
    if (!data) throw new Error('Respuesta inválida del servidor.');
    if (!res.ok || data.success === false) {
        throw new Error(data.error || 'No se pudo completar la operación.');
    }
    return data;
}

// ============================================
// ADMIN: detección del usuario
// ============================================
async function verificarAdmin() {
    if (adminChequeado) return adminEs;
    if (!artistaActual) { adminChequeado = true; adminEs = false; return false; }
    if (artistaActual.es_admin) { adminChequeado = true; adminEs = true; return true; }
    adminChequeado = true;
    try {
        const res = await apiRequest('/api/artistas/perfil');
        if (res && res.success && res.artista && res.artista.es_admin) {
            adminEs = true;
            artistaActual.es_admin = true;
            try { localStorage.setItem('artistaData', JSON.stringify(artistaActual)); } catch (e) { /* noop */ }
        } else {
            adminEs = false;
        }
    } catch (e) {
        adminChequeado = false;
        adminEs = false;
    }
    return adminEs;
}

function actualizarBotonAdmin() {
    // El icono vive en el header (junto a la campana) y lo sincroniza
    // galeria-ui según es_admin y el estado del panel (flecha al abrirlo).
    const abierto = vista === 'admin' && adminEs;
    document.body.classList.toggle('comcons-admin-abierto', abierto);
    actualizarVisibilidadIconosHeader(encontrarSeccionActual());
}

// ============================================
// LISTADO PÚBLICO
// ============================================
function tarjetaConcursoHTML(c, indice = 0, total = 1) {
    const portada = c.portada_url
        ? `<img class="comcons-hero-portada" src="${escapeHtml(imgUrl(c.portada_url, 1440))}" alt="" loading="lazy" decoding="async">`
        : `<div class="comcons-hero-fondo" aria-hidden="true"></div><img class="comcons-hero-marca" src="iconos/Comcons.svg" alt="" aria-hidden="true">`;
    const tipoLabel = c.tipo === 'fisico' ? 'Físico' : 'Digital';
    const tieneDescripcion = !!String(c.descripcion || '').trim();
    const abierto = !!c.inscripcion_abierta;
    const preAbierta = !!c.preinscripcion_abierta;
    const precio = formatearUSD(c.precio_inscripcion_centavos);
    const idEsc = escapeHtml(String(c.id));
    const pozoCents = Math.max(0, Math.round(Number(c.pozo_centavos || 0)));
    const pozoSvg = `
        <svg class="comcons-hero-pozo-icono" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
            <defs>
                <linearGradient id="pozoOroA-${idEsc}" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="#fff4c2"/>
                    <stop offset="42%" stop-color="#f5c542"/>
                    <stop offset="100%" stop-color="#c98a12"/>
                </linearGradient>
                <linearGradient id="pozoOroB-${idEsc}" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="#e8b532"/>
                    <stop offset="100%" stop-color="#a66f0c"/>
                </linearGradient>
            </defs>
            <circle cx="32" cy="32" r="29" fill="rgba(245,197,66,0.12)" stroke="rgba(245,197,66,0.38)" stroke-width="1"/>
            <g class="comcons-hero-pozo-destellos">
                <path d="M49 12l1.5 3.1 3.1 1.5-3.1 1.5L49 21.2l-1.5-3.1-3.1-1.5 3.1-1.5z" fill="#fff4c2"/>
                <path d="M14.5 37l1.1 2.2 2.2 1.1-2.2 1.1-1.1 2.2-1.1-2.2-2.2-1.1 2.2-1.1z" fill="#f5c542" opacity="0.85"/>
            </g>
            <!-- Pila de monedas -->
            <path d="M17 44.5v4c0 3 6.7 5.5 15 5.5s15-2.5 15-5.5v-4" fill="url(#pozoOroB-${idEsc})"/>
            <ellipse cx="32" cy="44.5" rx="15" ry="5.4" fill="url(#pozoOroA-${idEsc})"/>
            <path d="M19 38.8v4.2c0 2.9 5.8 5.2 13 5.2s13-2.3 13-5.2v-4.2" fill="url(#pozoOroB-${idEsc})"/>
            <ellipse cx="32" cy="38.8" rx="13" ry="4.8" fill="url(#pozoOroA-${idEsc})"/>
            <path d="M21 33.5v4c0 2.6 4.9 4.7 11 4.7s11-2.1 11-4.7v-4" fill="url(#pozoOroB-${idEsc})"/>
            <ellipse cx="32" cy="33.5" rx="11" ry="4.2" fill="url(#pozoOroA-${idEsc})"/>
            <!-- Moneda principal con estrella -->
            <g transform="rotate(-12 32 21)">
                <circle cx="32" cy="21" r="11" fill="url(#pozoOroA-${idEsc})"/>
                <circle cx="32" cy="21" r="8.4" fill="none" stroke="rgba(255,255,255,0.38)" stroke-width="1"/>
                <path d="M25.5 16.2c1.7-1.8 4-2.9 6.5-3.2" fill="none" stroke="rgba(255,255,255,0.65)" stroke-width="1.4" stroke-linecap="round"/>
                <path d="M32 15.1l1.8 3.6 4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4-2.9-2.8 4-.6z" fill="#3b2b07" opacity="0.72"/>
            </g>
        </svg>`;
    const mostrarPreinscritos = !!c.permite_preinscripcion;
    const preinscritos = Math.max(0, Number(c.preinscritos_count || 0));
    const minPartic = Math.max(0, Number(c.min_participantes || 0));
    const preinscritosValor = minPartic > 0 ? (preinscritos + ' / ' + minPartic) : String(preinscritos);
    let preinscritosSub = 'Pagos verificados';
    if (minPartic > 0) {
        preinscritosSub = c.minimo_alcanzado
            ? 'Mínimo alcanzado ✓'
            : ('Faltan ' + Math.max(0, minPartic - preinscritos) + ' para el mínimo');
    }
    const genteSvg = `
        <svg class="comcons-hero-pozo-icono" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
            <defs>
                <linearGradient id="pozoGente-${idEsc}" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="#fffbe8"/>
                    <stop offset="50%" stop-color="#f5d87a"/>
                    <stop offset="100%" stop-color="#c99a2e"/>
                </linearGradient>
            </defs>
            <circle cx="32" cy="32" r="29" fill="rgba(245,197,66,0.10)" stroke="rgba(245,197,66,0.34)" stroke-width="1"/>
            <g class="comcons-hero-pozo-destellos">
                <path d="M49 12l1.4 3 3 1.4-3 1.4L49 20.8l-1.4-3-3-1.4 3-1.4z" fill="#fff4c2"/>
            </g>
            <circle cx="19" cy="28.5" r="4.6" fill="url(#pozoGente-${idEsc})"/>
            <path d="M11.5 42.2c0-4.4 3.3-7.7 7.5-7.7s7.5 3.3 7.5 7.7v2.6h-15z" fill="url(#pozoGente-${idEsc})" opacity="0.78"/>
            <circle cx="45" cy="28.5" r="4.6" fill="url(#pozoGente-${idEsc})"/>
            <path d="M37.5 42.2c0-4.4 3.3-7.7 7.5-7.7s7.5 3.3 7.5 7.7v2.6h-15z" fill="url(#pozoGente-${idEsc})" opacity="0.78"/>
            <circle cx="32" cy="23.5" r="6.2" fill="url(#pozoGente-${idEsc})"/>
            <path d="M21 44.8c0-6 4.9-10.6 11-10.6s11 4.6 11 10.6v2.4H21z" fill="url(#pozoGente-${idEsc})"/>
        </svg>`;
    const slidePozo = (oculto) => `
        <div class="comcons-hero-pozo-slide"${oculto ? ' aria-hidden="true"' : ''}>
            <span class="comcons-hero-pozo-halo" aria-hidden="true"></span>
            ${pozoSvg}
            <span class="comcons-hero-pozo-etiqueta">Pozo de premios</span>
            <strong class="comcons-hero-pozo-monto" data-comcons-pozo="${pozoCents}">${escapeHtml(formatearUSD(pozoCents))}</strong>
        </div>`;
    const slidePreinscritos = `
        <div class="comcons-hero-pozo-slide">
            <span class="comcons-hero-pozo-halo" aria-hidden="true"></span>
            ${genteSvg}
            <span class="comcons-hero-pozo-etiqueta">Preinscritos</span>
            <strong class="comcons-hero-pozo-monto" data-comcons-preinscritos="${preinscritos}" data-comcons-preinscritos-min="${minPartic}">${escapeHtml(preinscritosValor)}</strong>
            <span class="comcons-hero-pozo-sub">${escapeHtml(preinscritosSub)}</span>
        </div>`;
    const accionCta = abierto ? 'Inscribirme' : (preAbierta ? 'Preinscribirme' : null);
    const precioTexto = 'Solo por: ' + precio;
    const miInscripcion = miInscripcionesPorComcon[String(c.id)] || null;
    const estadoMi = miInscripcion && miInscripcion.estado ? String(miInscripcion.estado) : '';
    const estadoCta = estadoMi ? estadoPagoCtaInfo(estadoMi, abierto || preAbierta) : null;
    const donantes = Array.isArray(c.donantes) ? c.donantes : [];
    const donantesCount = c.donantes_count != null ? Number(c.donantes_count) : donantes.length;
    const puedeAportar = !!c.puede_recibir_aportes;
    const enlaceAgradec = donantesCount > 0 ? `<button type="button" class="comcons-hero-enlace comcons-hero-enlace-agradec" data-comcons-ver-donantes="${idEsc}" aria-label="Ver agradecimientos (${donantesCount})">
        <span class="comcons-agradec-icono" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7-4.35-9.33-8.1C.9 9.9 2.17 5.6 5.9 4.74c2.02-.46 4 .31 5.26 1.86l.84 1.03.84-1.03c1.26-1.55 3.24-2.32 5.26-1.86 3.73.86 5 5.16 3.23 8.16C19 16.65 12 21 12 21Z"></path></svg>
        </span>
        <span class="comcons-enlace-texto">Agradecimientos</span>
        <span class="comcons-agradec-count">${donantesCount}</span>
    </button>` : '';
    let cta;
    if (estadoCta) {
        const attrCta = estadoCta.accion === 'acceder'
            ? `data-comcons-ver="${idEsc}" aria-label="Acceder al concurso"`
            : `data-comcons-estado="${idEsc}" aria-label="${escapeHtml(estadoCta.texto)} — ver estado de tu pago"`;
        if (estadoCta.sub) {
            cta = `<button type="button" class="comcons-btn comcons-btn-cta comcons-btn-estado comcons-btn-estado-${estadoCta.clase}" ${attrCta}>
                <span class="comcons-estado-icono comcons-verif-icono" aria-hidden="true">${estadoCta.icono}</span>
                <span class="comcons-verif-copy">
                    <span class="comcons-verif-label">${escapeHtml(estadoCta.texto)}</span>
                    <span class="comcons-verif-sub">${escapeHtml(estadoCta.sub)}</span>
                </span>

            </button>`;
        } else {
            cta = `<button type="button" class="comcons-btn comcons-btn-cta comcons-btn-estado comcons-btn-estado-${estadoCta.clase}" ${attrCta}>
                <span class="comcons-estado-icono" aria-hidden="true">${estadoCta.icono}</span>
                <span>${escapeHtml(estadoCta.texto)}</span>
            </button>`;
        }
    } else if (accionCta) {
        cta = `<button type="button" class="comcons-btn comcons-btn-acento comcons-btn-cta comcons-btn-con-precio" data-comcons-pago="${idEsc}" aria-label="${escapeHtml(accionCta)} — ${escapeHtml(precioTexto)}">
                <span class="comcons-cta-rodillo" aria-hidden="true">
                    <span class="comcons-cta-pista">
                        <span class="comcons-cta-item">${escapeHtml(accionCta)}</span>
                        <span class="comcons-cta-item comcons-cta-precio">${escapeHtml(precioTexto)}</span>
                        <span class="comcons-cta-item">${escapeHtml(accionCta)}</span>
                    </span>
                </span>
                <span class="comcons-cta-estatico">${escapeHtml(accionCta)} · ${escapeHtml(precioTexto)}</span>
            </button>`;
    } else {
        cta = `<button type="button" class="comcons-btn comcons-btn-primario comcons-btn-cta" data-comcons-ver="${idEsc}">Ver concurso</button>`;
    }
    return `
        <article class="comcons-hero-card" data-comcon-card="${idEsc}" aria-label="Concurso: ${escapeHtml(c.titulo || '')}">
            ${portada}
            <div class="comcons-hero-velo" aria-hidden="true"></div>
            <div class="comcons-hero-cabecera">
                <span class="comcons-hero-etiqueta">Concurso</span>
                <h3 class="comcons-hero-titulo">${escapeHtml(c.titulo || 'Concurso')}</h3>
                <div class="comcons-hero-fechas" aria-label="Fechas de inscripción">
                    <span>${escapeHtml(formatearFecha(c.fecha_apertura))}</span>
                    <span class="comcons-hero-fechas-sep" aria-hidden="true">—</span>
                    <span>${escapeHtml(formatearFecha(c.fecha_cierre))}</span>
                </div>
                <div class="comcons-hero-badges">
                    <span class="comcons-hero-chip">${tipoLabel}</span>
                    <span class="comcons-hero-chip fase-${escapeHtml(c.fase || '')}">${escapeHtml(faseEtiqueta(c.fase))}</span>
                </div>
                ${tieneDescripcion ? `<button type="button" class="comcons-hero-enlace comcons-hero-enlace-descripcion" data-comcons-descripcion="${idEsc}">Ver descripción</button>` : ''}
            </div>
            <div class="comcons-hero-contenido">
                <div class="comcons-hero-pozo-carrusel${mostrarPreinscritos ? ' con-preinscritos' : ''}" role="group" aria-label="${mostrarPreinscritos ? 'Pozo de premios y preinscritos' : 'Pozo de premios'}">
                    <div class="comcons-hero-pozo-track">
                        ${slidePozo(false)}
                        ${mostrarPreinscritos ? slidePreinscritos : ''}
                        ${mostrarPreinscritos ? slidePozo(true) : ''}
                    </div>
                </div>
                ${enlaceAgradec ? `<div class="comcons-hero-agradec-centro">${enlaceAgradec}</div>` : ''}
                <div class="comcons-hero-acciones">
                    ${cta}
                </div>
                ${!estadoCta && accionCta ? `<div class="comcons-hero-tasa" data-comcons-tasa="${Math.round(Number(c.precio_inscripcion_centavos || 0))}" hidden></div>` : ''}
                <div class="comcons-hero-enlaces-extra">
                    ${(abierto || preAbierta) ? `<button type="button" class="comcons-hero-enlace" data-comcons-bases="${idEsc}">
                        <svg class="comcons-hero-enlace-icono" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h8l4 4v14H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"></path><path d="M15 3v4h4"></path><path d="M9 12h6M9 16h6"></path></svg>
                        <span class="comcons-enlace-texto">Condiciones del concurso</span>
                    </button>` : ''}
                    ${puedeAportar ? `<button type="button" class="comcons-hero-enlace comcons-hero-enlace-aporte" data-comcons-aportar="${idEsc}">
                        <svg class="comcons-hero-enlace-icono" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-4.35-9.33-8.1C.9 9.9 2.17 5.6 5.9 4.74c2.02-.46 4 .31 5.26 1.86l.84 1.03.84-1.03c1.26-1.55 3.24-2.32 5.26-1.86 3.73.86 5 5.16 3.23 8.16C19 16.65 12 21 12 21Z"></path><path d="M12 8.5v6M9 11.5h6"></path></svg>
                        <span class="comcons-enlace-texto">Aportar al pozo</span>
                    </button>` : ''}
                </div>
            </div>
        </article>`;
}

function inicializarCarruselComcons(cont) {
    const carrusel = cont.querySelector('.comcons-carrusel');
    if (!carrusel) return;
    const puntos = $$('[data-comcons-punto]', cont);
    const flechas = $$('[data-comcons-carrusel]', cont);
    const tarjetas = () => Array.from(carrusel.querySelectorAll('.comcons-hero-card'));
    const indiceActual = () => {
        const cards = tarjetas();
        if (!cards.length) return 0;
        const centro = carrusel.scrollLeft + carrusel.clientWidth / 2;
        let idx = 0;
        let mejor = Infinity;
        cards.forEach((card, i) => {
            const c = card.offsetLeft + card.offsetWidth / 2;
            const d = Math.abs(c - centro);
            if (d < mejor) { mejor = d; idx = i; }
        });
        return idx;
    };
    const actualizar = () => {
        const idx = indiceActual();
        const total = tarjetas().length;
        puntos.forEach((p) => {
            const i = Number(p.getAttribute('data-comcons-punto'));
            p.classList.toggle('activo', i === idx);
            p.setAttribute('aria-current', i === idx ? 'true' : 'false');
        });
        flechas.forEach((b) => {
            const dir = b.getAttribute('data-comcons-carrusel');
            b.disabled = dir === 'prev' ? idx <= 0 : idx >= total - 1;
        });
    };
    let raf = null;
    carrusel.addEventListener('scroll', () => {
        if (raf) return;
        raf = requestAnimationFrame(() => { raf = null; actualizar(); });
    }, { passive: true });
    const ir = (idx) => {
        const cards = tarjetas();
        if (!cards.length) return;
        const card = cards[Math.max(0, Math.min(cards.length - 1, idx))];
        if (!card) return;
        const left = card.offsetLeft - (carrusel.clientWidth - card.offsetWidth) / 2;
        const sinMovimiento = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        carrusel.scrollTo({ left, behavior: sinMovimiento ? 'auto' : 'smooth' });
    };
    flechas.forEach((btn) => {
        btn.addEventListener('click', () => {
            const dir = btn.getAttribute('data-comcons-carrusel');
            ir(indiceActual() + (dir === 'next' ? 1 : -1));
        });
    });
    puntos.forEach((p) => p.addEventListener('click', () => ir(Number(p.getAttribute('data-comcons-punto')))));
    actualizar();
}

function htmlCarruselConcursos(concursos) {
    const flechaIzq = '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"></polyline></svg>';
    const flechaDer = '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"></polyline></svg>';
    const varios = concursos.length > 1;
    return `
        <div class="comcons-carrusel-wrap${varios ? ' con-indicador' : ''}">
            ${varios ? `<button type="button" class="comcons-carrusel-flecha prev" data-comcons-carrusel="prev" aria-label="Concurso anterior">${flechaIzq}</button>` : ''}
            <div class="comcons-carrusel" id="comcons-carrusel" aria-label="Concursos">
                ${concursos.map((c, i) => tarjetaConcursoHTML(c, i, concursos.length)).join('')}
            </div>
            ${varios ? `<button type="button" class="comcons-carrusel-flecha next" data-comcons-carrusel="next" aria-label="Concurso siguiente">${flechaDer}</button>` : ''}
            ${varios ? `<div class="comcons-carrusel-puntos" role="tablist" aria-label="Seleccionar concurso">
                ${concursos.map((c, i) => `<button type="button" class="comcons-carrusel-punto${i === 0 ? ' activo' : ''}" data-comcons-punto="${i}" role="tab" aria-label="Concurso ${i + 1}: ${escapeHtml(c.titulo || '')}"></button>`).join('')}
            </div>` : ''}
        </div>`;
}

function htmlCargandoPuntos(label = 'Cargando…') {
    return `<div class="comcons-cargando-puntos" role="status" aria-label="${escapeHtml(label)}"><span aria-hidden="true"></span><span aria-hidden="true"></span><span aria-hidden="true"></span></div>`;
}

function htmlVacioConcursos({ titulo, texto, accion = '' }) {
    return `<div class="comcons-vacio comcons-vacio-ilustrado" role="status">
        <div class="comcons-vacio-arte" aria-hidden="true">
            <span class="comcons-vacio-halo"></span>
            <span class="comcons-vacio-orbita orbita-1"><i></i></span>
            <span class="comcons-vacio-orbita orbita-2"><i></i></span>
            <span class="comcons-vacio-icono">
                <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="32" cy="25" r="13"></circle>
                    <path d="M32 17.5l2.3 4.7 5.2.8-3.8 3.7.9 5.2-4.6-2.5-4.6 2.5.9-5.2-3.8-3.7 5.2-.8L32 17.5Z" fill="currentColor" stroke="none"></path>
                    <path d="M24 37l-4 18 12-6 12 6-4-18"></path>
                </svg>
            </span>
            <span class="comcons-vacio-destello d1">✦</span>
            <span class="comcons-vacio-destello d2">✦</span>
            <span class="comcons-vacio-destello d3">·</span>
        </div>
        <strong class="comcons-vacio-titulo">${escapeHtml(titulo)}</strong>
        ${texto ? `<span class="comcons-vacio-texto">${escapeHtml(texto)}</span>` : ''}
        ${accion}
    </div>`;
}

async function renderLista(opciones = {}) {
    document.body.classList.remove('comcons-admin-en-formulario');
    cancelarPreloaderComcons();
    vista = 'lista';
    concursoActualId = null;
    if (!opciones.conservarTabs) pintarTabsComcons();
    marcarModoCarruselComcons(true);
    const cont = document.getElementById('comcons-vista');
    if (!cont) return;
    cont.innerHTML = htmlCargandoPuntos('Cargando concursos');
    await verificarAdmin();
    actualizarBotonAdmin();
    let res;
    let resMis = null;
    try {
        const [resC, resM] = await Promise.all([
            apiRequest('/comcons', { cache: 'no-store' }),
            artistaActual ? apiRequest('/comcons/mis-inscripciones', { cache: 'no-store' }).catch(() => null) : Promise.resolve(null)
        ]);
        res = resC;
        resMis = resM;
    } catch (e) {
        cont.innerHTML = `<div class="comcons-aviso error">${escapeHtml(mensajeError(e, 'No se pudieron cargar los concursos.'))}</div>`;
        return;
    }
    if (!res || !res.success) {
        cont.innerHTML = '<div class="comcons-aviso error">No se pudieron cargar los concursos.</div>';
        return;
    }
    miInscripcionesPorComcon = {};
    if (resMis && resMis.success && Array.isArray(resMis.inscripciones)) {
        resMis.inscripciones.forEach((i) => {
            if (i && i.comcon_id != null) miInscripcionesPorComcon[String(i.comcon_id)] = i;
        });
    }
    const concursos = Array.isArray(res.comcons) ? res.comcons : [];
    concursosPublicosCache = {};
    concursos.forEach((c) => {
        if (c && c.id != null) concursosPublicosCache[String(c.id)] = c;
        if (c && c.mi_inscripcion && c.mi_inscripcion.estado) {
            miInscripcionesPorComcon[String(c.id)] = { ...(miInscripcionesPorComcon[String(c.id)] || {}), ...c.mi_inscripcion };
        }
    });
    const coincideFiltro = (c) => {
        if (filtroFase === 'todos') return true;
        if (filtroFase === 'proximo') return c.fase === 'proximo' || c.fase === 'en_espera';
        if (filtroFase === 'en_juicio') return c.fase === 'en_juicio' || c.fase === 'en_deliberacion';
        return c.fase === filtroFase;
    };
    const visibles = concursos.filter(coincideFiltro);
    let html = '';
    if (!visibles.length) {
        if (concursos.length) {
            html = htmlVacioConcursos({
                titulo: 'Aún no hay concursos aquí',
                texto: 'Prueba con otro filtro o vuelve pronto.'
            });
        } else {
            html = htmlVacioConcursos({
                titulo: 'Aún no hay concursos publicados',
                texto: adminEs ? 'Crea el primero desde el Panel admin.' : 'Vuelve pronto para descubrir los próximos.'
            });
        }
    } else {
        html = htmlCarruselConcursos(visibles);
    }
    cont.innerHTML = html;
    if (visibles.length) {
        inicializarCarruselComcons(cont);
        animarPozosTarjetas();
        aplicarTasaEnTarjetas();
        cargarTasaBcv().then(() => aplicarTasaEnTarjetas());
    }
}

// ============================================
// DETALLE DEL CONCURSO
// ============================================
function htmlPagoResumen(pago) {
    if (!pago) return '';
    const partes = [
        `<p><strong>Pago:</strong> ${escapeHtml(metodoEtiqueta(pago.metodo))} · Ref. ${escapeHtml(pago.referencia || '—')} · ${escapeHtml(formatearUSD(pago.monto_usd_centavos))}` +
        (pago.monto_recibido ? ` · enviado: ${escapeHtml(String(pago.monto_recibido))}${pago.moneda ? ' ' + escapeHtml(String(pago.moneda)) : ''}` : '') +
        ` · Estado: ${escapeHtml(pagoEstadoEtiqueta(pago.estado))}` +
        `</p>`
    ];
    const origenPago = [];
    if (pago.fecha_pago_real) origenPago.push('Fecha del pago: ' + escapeHtml(String(pago.fecha_pago_real)));
    if (pago.banco_origen) origenPago.push('Banco: ' + escapeHtml(String(pago.banco_origen)));
    if (pago.telefono_origen) origenPago.push('Teléfono origen: ' + escapeHtml(String(pago.telefono_origen)));
    if (pago.cuenta_origen) origenPago.push('Cuenta origen: ' + escapeHtml(String(pago.cuenta_origen)));
    if (origenPago.length) partes.push(`<p class="comcons-ayuda">${origenPago.join(' · ')}</p>`);
    if (pago.created_at) partes.push(`<p class="comcons-ayuda">Enviado el ${escapeHtml(formatearFechaHora(pago.created_at))}</p>`);
    if (pago.reembolsado_en) partes.push(`<p class="comcons-ayuda">Reembolsado el ${escapeHtml(formatearFechaHora(pago.reembolsado_en))}${pago.reembolso_referencia ? ' · Ref. ' + escapeHtml(String(pago.reembolso_referencia)) : ''}</p>`);
    if (pago.comprobante_url) {
        partes.push(`<p><a href="${escapeHtml(String(pago.comprobante_url))}" target="_blank" rel="noopener">Ver comprobante</a></p>`);
    }
    return `<div class="comcons-bloque">${partes.join('')}</div>`;
}

function htmlFormularioPago(comcon, metodos, esPreinscripcion) {
    const m = metodos || {};
    const precioUSD = Number(comcon.precio_inscripcion_centavos || 0) / 100;
    const tasa = Number(m.tasa_ves_por_usd || 0);
    const montoBs = tasa > 0 ? (precioUSD * tasa).toFixed(2) : null;
    const pmTieneDatos = !!(m.pago_movil_banco || m.pago_movil_telefono || m.pago_movil_rif || m.pago_movil_titular);
    const binTieneDatos = !!(m.binance_id || m.binance_usdt_red);
    const v = (x) => escapeHtml(String(x == null ? '' : x));
    return `
        <form id="comcons-form-pago" class="comcons-form" novalidate>
            <h4>${esPreinscripcion ? 'Pagar preinscripción y reservar mi plaza' : 'Pagar inscripción y enviar comprobante'}</h4>
            <p class="comcons-ayuda">${esPreinscripcion
                ? 'Paga y envía el comprobante. Cuando el administrador verifique el pago, tu plaza quedará reservada; la obra se subirá cuando abra el concurso.'
                : 'Primero pagas y envías el comprobante. Cuando el administrador verifique el pago se habilitará la subida de tu obra (una sola obra por artista y concurso).'}</p>
            <div class="comcons-form-grid">
                <div class="comcons-campo">
                    <span>Método de pago</span>
                    <select id="comcons-metodo" name="metodo">
                        <option value="pago_movil">Pago Móvil (Bs)</option>
                        <option value="binance">Binance (USDT)</option>
                    </select>
                </div>
            </div>
            <div class="comcons-pago-datos" data-pago-metodo="pago_movil">
                <h4>Pago Móvil</h4>
                ${pmTieneDatos ? `<dl>
                    ${m.pago_movil_banco ? `<dt>Banco</dt><dd>${v(m.pago_movil_banco)}</dd>` : ''}
                    ${m.pago_movil_telefono ? `<dt>Teléfono</dt><dd>${v(m.pago_movil_telefono)}</dd>` : ''}
                    ${m.pago_movil_rif ? `<dt>RIF</dt><dd>${v(m.pago_movil_rif)}</dd>` : ''}
                    ${m.pago_movil_titular ? `<dt>Titular</dt><dd>${v(m.pago_movil_titular)}</dd>` : ''}
                </dl>` : '<div class="comcons-aviso advertencia">El administrador aún no ha configurado los datos de Pago Móvil.</div>'}
                <p class="comcons-pago-monto">Monto: ${escapeHtml(formatearUSD(comcon.precio_inscripcion_centavos))}${montoBs ? ` (≈ ${escapeHtml(montoBs)} Bs a tasa ${escapeHtml(String(tasa))} Bs/USD)` : ' — la tasa de cambio aún no está configurada.'}</p>
            </div>
            <div class="comcons-pago-datos hidden" data-pago-metodo="binance">
                <h4>Binance</h4>
                ${binTieneDatos ? `<dl>
                    ${m.binance_id ? `<dt>ID / usuario</dt><dd>${v(m.binance_id)}</dd>` : ''}
                    ${m.binance_usdt_red ? `<dt>Red</dt><dd>${v(m.binance_usdt_red)}</dd>` : ''}
                </dl>` : '<div class="comcons-aviso advertencia">El administrador aún no ha configurado los datos de Binance.</div>'}
                <p class="comcons-pago-monto">Monto: ${escapeHtml(precioUSD.toFixed(2))} USDT</p>
            </div>
            ${m.instrucciones ? `<div class="comcons-bloque"><p class="comcons-texto-largo">${textoConSaltos(m.instrucciones)}</p></div>` : ''}
            <label class="comcons-campo">
                <span>Referencia del pago *</span>
                <input name="referencia" type="text" required minlength="3" maxlength="150" autocomplete="off" placeholder="Últimos dígitos / número de transacción">
            </label>
            <label class="comcons-campo">
                <span>Monto enviado</span>
                <input name="monto_recibido" type="text" maxlength="60" autocomplete="off" placeholder="Ej: 2500,00 Bs / 5 USDT">
            </label>
            <label class="comcons-campo">
                <span>Comprobante de pago *</span>
                <input name="comprobante" type="file" accept="image/*" required>
            </label>
            <p class="comcons-ayuda">Formatos permitidos: JPG, PNG, WEBP, GIF, AVIF, HEIC. Máximo 10 MB.</p>
            <div class="comcons-form-msg" role="alert" aria-live="polite"></div>
            <div class="comcons-form-acciones">
                <button type="submit" class="comcons-btn comcons-btn-primario">Enviar comprobante</button>
            </div>
        </form>`;
}

function htmlFormularioObra(comcon) {
    const anio = new Date().getFullYear();
    return `
        <form id="comcons-form-obra" class="comcons-form">
            <h4>Crear mi obra del concurso</h4>
            <p class="comcons-ayuda">Solo puedes enviar una obra por artista y concurso. Al enviarla aparecerá en la galería general con la etiqueta de este Comcon.${comcon.tipo === 'fisico' ? ' Concurso físico: aquí subes las fotos y la ficha; las bases indican cómo entregar la obra original.' : ''}</p>
            <div class="comcons-form-grid">
                <label class="comcons-campo">
                    <span>Título de la obra *</span>
                    <input name="titulo" type="text" required maxlength="200">
                </label>
                <label class="comcons-campo">
                    <span>Año</span>
                    <input name="ano" type="text" inputmode="numeric" maxlength="10" value="${anio}">
                </label>
                <label class="comcons-campo">
                    <span>Técnica</span>
                    <input name="descripcion_tecnica" type="text" maxlength="500">
                </label>
                <label class="comcons-campo">
                    <span>Soporte</span>
                    <input name="soporte" type="text" maxlength="255">
                </label>
                <label class="comcons-campo">
                    <span>Ancho (cm)</span>
                    <input name="ancho" type="number" min="0" step="0.01">
                </label>
                <label class="comcons-campo">
                    <span>Alto (cm)</span>
                    <input name="alto" type="number" min="0" step="0.01">
                </label>
            </div>
            <label class="comcons-campo">
                <span>Descripción artística</span>
                <textarea name="descripcion_artistica" rows="4" maxlength="5000"></textarea>
            </label>
            <label class="comcons-campo">
                <span>Imágenes de la obra * (máximo 5)</span>
                <input id="comcons-obra-imagenes" name="imagenes" type="file" accept="image/*" multiple required>
            </label>
            <p class="comcons-ayuda">La primera imagen será la portada. Máximo 10 MB por imagen.</p>
            <div class="comcons-form-msg" role="alert" aria-live="polite"></div>
            <div class="comcons-form-acciones">
                <button type="submit" class="comcons-btn comcons-btn-primario">Enviar obra al concurso</button>
            </div>
        </form>`;
}

function htmlPanelInscripcion(comcon, mi, metodos, esArtistaUsuario) {
    const fase = comcon.fase || '';
    const abierto = !!comcon.inscripcion_abierta;
    const preAbierta = !!comcon.preinscripcion_abierta;
    const esPre = preAbierta && !abierto;
    const pagoDisponible = abierto || preAbierta;
    const precio = formatearUSD(comcon.precio_inscripcion_centavos);
    const min = Number(comcon.min_participantes || 0);
    const preinscritos = Number(comcon.preinscritos_count || 0);
    const faltan = Number(comcon.faltan_participantes || Math.max(0, min - preinscritos));

    if (!mi) {
        if (!artistaActual) {
            return '<div class="comcons-aviso info">Inicia sesión para inscribirte en este concurso.</div>';
        }
        if (!esArtistaUsuario) {
            return '<div class="comcons-aviso info">Solo los artistas pueden inscribirse en los Comcons.</div>';
        }
        if (fase === 'cancelado') {
            return '<div class="comcons-aviso error">Este concurso fue cancelado. Los pagos verificados se reembolsan.</div>';
        }
        if (preAbierta) {
            let msg;
            if (fase === 'en_espera') {
                msg = `El concurso está en espera de alcanzar el mínimo de ${min} participantes (van ${preinscritos}). Seguimos aceptando preinscripciones pagadas; al lograrlo, el concurso se abrirá automáticamente.`;
            } else {
                msg = `Preinscripción abierta: paga ${precio} USD para reservar tu plaza. La obra se sube cuando abra el concurso (${formatearFechaHora(comcon.fecha_apertura)}).`;
            }
            return `
                <div class="comcons-aviso advertencia">${escapeHtml(msg)}</div>
                <div class="comcons-aviso info">Si el concurso se cancela o no se alcanza el mínimo, se reembolsa el 100 %. La obra se sube solo al abrir el concurso.</div>
                <div class="comcons-form-acciones">
                    <button type="button" class="comcons-btn comcons-btn-acento" data-comcons-pago="${escapeHtml(String(comcon.id))}">Preinscribirme</button>
                </div>`;
        }
        if (!abierto) {
            let msg = 'Las inscripciones no están abiertas.';
            if (fase === 'proximo') msg = 'Las inscripciones abren el ' + formatearFechaHora(comcon.fecha_apertura) + '.';
            else if (fase === 'en_espera') msg = `El concurso está en espera de alcanzar el mínimo de ${min} participantes (faltan ${faltan}).`;
            else if (fase === 'en_juicio') msg = 'Las inscripciones están cerradas. El concurso está en etapa de juicio.';
            else if (fase === 'finalizado') msg = 'Este concurso ya finalizó.';
            return `<div class="comcons-aviso info">${escapeHtml(msg)}</div>`;
        }
        return `
            <div class="comcons-aviso advertencia">Para participar debes pagar ${escapeHtml(precio)} USD y enviar tu comprobante. Cuando el administrador verifique el pago se habilitará la subida de tu obra.</div>
            <div class="comcons-form-acciones">
                <button type="button" class="comcons-btn comcons-btn-acento" data-comcons-pago="${escapeHtml(String(comcon.id))}">Inscribirme</button>
            </div>`;
    }

    const estado = mi.estado || 'pendiente_pago';
    const pill = `<span class="comcons-estado-pill ${escapeHtml(estado)}">${escapeHtml(estadoInscripcionEtiqueta(estado))}</span>`;
    let html = `<div class="comcons-inscripcion-estado">${pill}</div>`;

    if (estado === 'reembolsada') {
        const pagoEstado = mi.pago ? String(mi.pago.estado || '') : '';
        const textoReembolso = pagoEstado === 'reembolsado'
            ? 'El concurso fue cancelado y tu reembolso (100 %) ya fue marcado como realizado.'
            : 'El concurso fue cancelado. Tu pago quedó marcado para reembolso del 100 %.';
        html += `<div class="comcons-aviso info">${escapeHtml(textoReembolso)}</div>${htmlPagoResumen(mi.pago)}`;
        return html;
    }

    if (estado === 'pendiente_pago') {
        const msg = esPre
            ? 'Tu comprobante de preinscripción fue enviado. Un administrador lo revisará y luego tu plaza quedará reservada.'
            : 'Tu comprobante fue enviado. Un administrador lo revisará y luego se habilitará la subida de tu obra.';
        html += `<div class="comcons-aviso info">${escapeHtml(msg)}</div>${htmlPagoResumen(mi.pago)}`;
        return html;
    }

    if (estado === 'rechazada') {
        html += `<div class="comcons-aviso error">Tu pago fue rechazado${mi.motivo_rechazo ? ': ' + escapeHtml(mi.motivo_rechazo) : '.'}</div>${htmlPagoResumen(mi.pago)}`;
        if (fase === 'cancelado' || mi.motivo_rechazo === 'Concurso cancelado') {
            return html;
        }
        if (pagoDisponible && esArtistaUsuario) {
            html += `<div class="comcons-aviso info">Puedes enviar un nuevo comprobante de pago.</div>
                <div class="comcons-form-acciones">
                    <button type="button" class="comcons-btn comcons-btn-acento" data-comcons-pago="${escapeHtml(String(comcon.id))}">Enviar nuevo comprobante</button>
                </div>`;
        } else if (!pagoDisponible) {
            html += '<div class="comcons-aviso info">Las inscripciones ya están cerradas.</div>';
        }
        return html;
    }

    if (estado === 'pago_confirmado') {
        if (abierto && esArtistaUsuario) {
            html += `<div class="comcons-aviso exito">¡Pago verificado! Ya puedes crear y enviar tu obra del concurso.</div>${htmlPagoResumen(mi.pago)}${htmlFormularioObra(comcon)}`;
        } else if (fase === 'proximo' || fase === 'en_espera') {
            const detalle = fase === 'proximo'
                ? `El concurso abrirá el ${formatearFechaHora(comcon.fecha_apertura)}.`
                : `El concurso se abrirá automáticamente cuando se alcance el mínimo de ${min} participantes (van ${preinscritos}).`;
            html += `<div class="comcons-aviso exito">¡Plaza reservada! Tu pago de preinscripción fue verificado; la obra se sube solo al abrir el concurso.</div>`;
            html += `<div class="comcons-aviso info">${escapeHtml(detalle)}</div>${htmlPagoResumen(mi.pago)}`;
        } else if (fase === 'cancelado') {
            html += '<div class="comcons-aviso error">Este concurso fue cancelado. Tu pago se reembolsa.</div>';
        } else {
            html += `<div class="comcons-aviso advertencia">El concurso ya no está abierto para subir obras. Contacta al administrador.</div>${htmlPagoResumen(mi.pago)}`;
        }
        return html;
    }

    // completa / finalista / ganadora
    if (mi.obra) {
        const o = mi.obra;
        html += `
            <div class="comcons-aviso exito">Tu obra está participando en este concurso.</div>
            <div class="comcons-obra-propia">
                ${o.imagen_url ? `<img src="${escapeHtml(imgUrl(o.imagen_url, 300))}" alt="${escapeHtml(o.titulo || '')}" loading="lazy">` : ''}
                <div class="comcons-obra-propia-info">
                    <strong>${escapeHtml(o.titulo || 'Sin título')}</strong>
                    <span>${escapeHtml([o.ano, o.descripcion_tecnica, o.soporte].filter(Boolean).join(' · '))}</span>
                    <button type="button" class="comcons-btn comcons-btn-secundario comcons-btn-pequeno" data-comcons-obra="${escapeHtml(String(o.id))}">Ver obra</button>
                </div>
            </div>`;
    } else {
        html += '<div class="comcons-aviso info">Tu inscripción está completa.</div>';
    }
    return html;
}

function htmlParticipantes(participantes) {
    if (!participantes.length) {
        return '<section class="comcons-participantes"><h3>Obras participantes (0)</h3><p class="comcons-vacio">Aún no hay obras participantes.</p></section>';
    }
    const cards = participantes.map((p) => `
        <button type="button" class="comcons-obra-card" data-comcons-obra="${escapeHtml(String(p.obra_id))}">
            <div class="comcons-obra-img">
                ${p.imagen_url ? `<img src="${escapeHtml(imgUrl(p.imagen_url, 400))}" alt="${escapeHtml(p.titulo || '')}" loading="lazy">` : ''}
            </div>
            <div class="comcons-obra-info">
                <strong>${escapeHtml(p.titulo || 'Sin título')}</strong>
                <span>${escapeHtml(p.nombre_artista || 'Artista')}</span>
                ${p.inscripcion_estado === 'ganadora' ? '<span class="comcons-badge ganadora">🏆 Ganadora</span>' : ''}
                ${p.inscripcion_estado === 'finalista' ? '<span class="comcons-badge finalista">Finalista</span>' : ''}
            </div>
        </button>`).join('');
    return `<section class="comcons-participantes"><h3>Obras participantes (${participantes.length})</h3><div class="comcons-grid-obras">${cards}</div></section>`;
}

function bindFormPago(form, comconId) {
    const select = form.querySelector('#comcons-metodo');
    if (select) initCustomSelect(select, 'Selecciona método de pago');
    const bloques = $$('[data-pago-metodo]', form);
    const actualizar = () => {
        bloques.forEach((b) => b.classList.toggle('hidden', b.getAttribute('data-pago-metodo') !== select.value));
    };
    if (select) {
        select.addEventListener('change', actualizar);
        actualizar();
    }
    form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const msg = form.querySelector('.comcons-form-msg');
        const btn = form.querySelector('button[type="submit"]');
        const refInput = form.querySelector('input[name="referencia"]');
        const fileInput = form.querySelector('input[name="comprobante"]');
        const montoInput = form.querySelector('input[name="monto_recibido"]');
        const referencia = refInput ? refInput.value.trim() : '';
        if (referencia.length < 3) {
            setMsg(msg, 'error', 'Ingresa la referencia del pago (mínimo 3 caracteres).');
            if (refInput) refInput.focus();
            return;
        }
        if (!fileInput || !fileInput.files || !fileInput.files[0]) {
            setMsg(msg, 'error', 'Debes adjuntar el comprobante de pago.');
            return;
        }
        const fd = new FormData();
        fd.append('metodo', select ? select.value : 'pago_movil');
        fd.append('referencia', referencia);
        if (montoInput && montoInput.value.trim()) fd.append('monto_recibido', montoInput.value.trim());
        fd.append('comprobante', fileInput.files[0]);
        btn.disabled = true;
        setMsg(msg, 'info', 'Enviando comprobante…');
        try {
            const res = await subirFormData(`/comcons/${encodeURIComponent(String(comconId))}/inscripciones`, fd);
            setMsg(msg, 'exito', res.message || 'Pago enviado.');
            await renderDetalle(comconId, { enfoque: 'inscripcion' });
        } catch (err) {
            setMsg(msg, 'error', mensajeError(err, 'No se pudo enviar el comprobante.'));
            btn.disabled = false;
        }
    });
}

function bindFormObra(form, comconId) {
    form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const msg = form.querySelector('.comcons-form-msg');
        const btn = form.querySelector('button[type="submit"]');
        const tituloInput = form.querySelector('input[name="titulo"]');
        const titulo = tituloInput ? tituloInput.value.trim() : '';
        if (!titulo) {
            setMsg(msg, 'error', 'El título de la obra es obligatorio.');
            if (tituloInput) tituloInput.focus();
            return;
        }
        const fileInput = form.querySelector('#comcons-obra-imagenes');
        const files = (fileInput && fileInput.files) ? Array.from(fileInput.files) : [];
        if (!files.length) {
            setMsg(msg, 'error', 'Debes subir al menos una imagen de la obra.');
            return;
        }
        if (files.length > 5) {
            setMsg(msg, 'error', 'Puedes subir como máximo 5 imágenes.');
            return;
        }
        const fd = new FormData();
        fd.append('titulo', titulo);
        ['ano', 'descripcion_tecnica', 'soporte', 'descripcion_artistica', 'ancho', 'alto'].forEach((campo) => {
            const el = form.querySelector(`[name="${campo}"]`);
            if (el && String(el.value || '').trim()) fd.append(campo, String(el.value).trim());
        });
        files.forEach((file, i) => fd.append('imagen_' + i, file));
        btn.disabled = true;
        setMsg(msg, 'info', 'Subiendo obra…');
        try {
            const res = await subirFormData(`/comcons/${encodeURIComponent(String(comconId))}/obra`, fd);
            setMsg(msg, 'exito', res.message || 'Obra enviada.');
            await renderDetalle(comconId, { enfoque: 'inscripcion' });
        } catch (err) {
            setMsg(msg, 'error', mensajeError(err, 'No se pudo enviar la obra.'));
            btn.disabled = false;
        }
    });
}

function htmlParrafoDescripcionConLetra(texto, esEntrada) {
    if (!esEntrada) return textoConSaltos(texto);
    const m = String(texto || '').match(/^([^A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]*)([A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9])([\s\S]*)$/);
    if (!m) return textoConSaltos(texto);
    return `${escapeHtml(m[1])}<span class="comcons-desc-letra">${escapeHtml(m[2])}</span>${textoConSaltos(m[3])}`;
}

let descripcionModalKeyHandler = null;

function cerrarModalDescripcionConcurso() {
    const overlay = document.getElementById('comcons-desc-modal-overlay');
    if (overlay) overlay.remove();
    if (descripcionModalKeyHandler) {
        document.removeEventListener('keydown', descripcionModalKeyHandler);
        descripcionModalKeyHandler = null;
    }
}

function aplicarFondoModalDescripcion(modalEl, comcon) {
    const fondo = modalEl ? modalEl.querySelector('.comcons-desc-modal-fondo') : null;
    if (!fondo || !comcon || !comcon.portada_url) return;
    const url = imgUrl(comcon.portada_url, 1440);
    if (!url) return;
    fondo.style.backgroundImage = `url("${String(url).replace(/"/g, '%22')}")`;
}

async function abrirModalDescripcionConcurso(id) {
    if (!id) return;
    cerrarModalDescripcionConcurso();
    const overlay = document.createElement('div');
    overlay.id = 'comcons-desc-modal-overlay';
    overlay.className = 'comcons-desc-modal-overlay';
    overlay.innerHTML = `
        <div class="comcons-desc-modal" role="dialog" aria-modal="true" lang="es" aria-labelledby="comcons-desc-modal-titulo">
            <div class="comcons-desc-modal-fondo" aria-hidden="true"></div>
            <button type="button" class="comcons-desc-modal-cerrar" aria-label="Cerrar descripción">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>
            </button>
            <div class="comcons-desc-modal-cargando">Cargando descripción…</div>
        </div>`;
    overlay.addEventListener('click', (ev) => {
        if (ev.target === overlay) cerrarModalDescripcionConcurso();
    });
    document.body.appendChild(overlay);
    descripcionModalKeyHandler = (ev) => {
        if (ev.key === 'Escape') {
            ev.preventDefault();
            cerrarModalDescripcionConcurso();
        }
    };
    document.addEventListener('keydown', descripcionModalKeyHandler);
    const modalInicial = overlay.querySelector('.comcons-desc-modal');
    modalInicial.querySelector('.comcons-desc-modal-cerrar').addEventListener('click', cerrarModalDescripcionConcurso);
    try {
        let comcon = concursosPublicosCache[String(id)];
        if (!comcon || typeof comcon.descripcion === 'undefined') {
            const res = await apiRequest(`/comcons/${encodeURIComponent(String(id))}`);
            if (res && res.success && res.comcon) {
                comcon = res.comcon;
                concursosPublicosCache[String(res.comcon.id)] = res.comcon;
            }
        }
        if (!overlay.isConnected) return;
        if (!comcon) throw new Error('Concurso no encontrado.');
        const descripcion = String(comcon.descripcion || '').trim();
        const parrafos = descripcion
            ? descripcion.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
            : [];
        if (!parrafos.length && descripcion) parrafos.push(descripcion);
        const cuerpo = parrafos.length
            ? `<div class="comcons-desc-modal-parrafos">${parrafos.map((p, i) => `<p class="${i === 0 ? 'comcons-desc-modal-entrada' : ''}">${textoConSaltos(p)}</p>`).join('')}</div>`
            : '<p class="comcons-desc-modal-vacio">Este concurso aún no tiene descripción.</p>';
        const modal = overlay.querySelector('.comcons-desc-modal');
        modal.innerHTML = `
            <div class="comcons-desc-modal-fondo" aria-hidden="true"></div>
            <button type="button" class="comcons-desc-modal-cerrar" aria-label="Cerrar descripción">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>
            </button>
            <div class="comcons-desc-modal-contenido">
                <div class="comcons-desc-modal-cabecera">
                    <h3 id="comcons-desc-modal-titulo">${escapeHtml(comcon.titulo || 'Concurso')}</h3>
                </div>
                <div class="comcons-desc-modal-cuerpo">
                    ${cuerpo}
                </div>
            </div>`;
        aplicarFondoModalDescripcion(modal, comcon);
        modal.querySelector('.comcons-desc-modal-cerrar').addEventListener('click', cerrarModalDescripcionConcurso);
        const btnCerrar = modal.querySelector('.comcons-desc-modal-cerrar');
        if (btnCerrar && typeof btnCerrar.focus === 'function') {
            try { btnCerrar.focus({ preventScroll: true }); } catch (e) { /* noop */ }
        }
    } catch (e) {
        if (!overlay.isConnected) return;
        const modal = overlay.querySelector('.comcons-desc-modal');
        modal.innerHTML = `
            <div class="comcons-desc-modal-fondo" aria-hidden="true"></div>
            <button type="button" class="comcons-desc-modal-cerrar" aria-label="Cerrar descripción">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>
            </button>
            <div class="comcons-desc-modal-contenido">
                <div class="comcons-desc-modal-cuerpo">
                    <p class="comcons-desc-modal-vacio">${escapeHtml(mensajeError(e, 'No se pudo cargar la descripción.'))}</p>
                </div>
            </div>`;
        modal.querySelector('.comcons-desc-modal-cerrar').addEventListener('click', cerrarModalDescripcionConcurso);
    }
}

async function renderDetalle(id, opciones = {}) {
    document.body.classList.remove('comcons-admin-en-formulario');
    cancelarPreloaderComcons();
    ocultarTabsComcons();
    marcarModoCarruselComcons(false);
    vista = 'detalle';
    concursoActualId = id;
    actualizarBotonAdmin();
    const cont = document.getElementById('comcons-vista');
    if (!cont) return;
    cont.innerHTML = '<div class="comcons-cargando">Cargando concurso…</div>';

    let resDetalle;
    try {
        const [detalle, miRes, metodosRes] = await Promise.all([
            apiRequest(`/comcons/${encodeURIComponent(String(id))}`),
            apiRequest(`/comcons/${encodeURIComponent(String(id))}/mi-inscripcion`).catch(() => null),
            apiRequest('/comcons/metodos-pago').catch(() => null)
        ]);
        resDetalle = detalle;
        if (!resDetalle || !resDetalle.success) {
            cont.innerHTML = '<div class="comcons-aviso error">Concurso no encontrado.</div>';
            return;
        }
        const comcon = resDetalle.comcon;
        if (comcon && comcon.id != null) concursosPublicosCache[String(comcon.id)] = comcon;
        const participantes = Array.isArray(resDetalle.participantes) ? resDetalle.participantes : [];
        const mi = (miRes && miRes.success) ? miRes.inscripcion : null;
        const metodos = (metodosRes && metodosRes.success) ? metodosRes.metodos : {};
        const tipoLabel = comcon.tipo === 'fisico' ? 'Concurso físico' : 'Concurso digital';
        const html = `
            <button type="button" class="comcons-volver" data-comcons-volver>← Volver a Comcons</button>
            <article class="comcons-detalle">
                ${comcon.portada_url ? `<div class="comcons-detalle-portada"><img src="${escapeHtml(imgUrl(comcon.portada_url, 1200))}" alt="" loading="lazy"></div>` : ''}
                <div class="comcons-detalle-cabecera">
                    <div class="comcons-detalle-badges">
                        <span class="comcons-chip tipo">${tipoLabel}</span>
                        <span class="comcons-chip fase-${escapeHtml(comcon.fase || '')}">${escapeHtml(faseEtiqueta(comcon.fase))}</span>
                    </div>
                    <h2 class="comcons-detalle-titulo">${escapeHtml(comcon.titulo || 'Concurso')}</h2>
                    <div class="comcons-datos-grid">
                        <div class="comcons-dato"><span class="comcons-dato-etiqueta">Inscripciones</span><span class="comcons-dato-valor">${escapeHtml(formatearFechaHora(comcon.fecha_apertura))} – ${escapeHtml(formatearFechaHora(comcon.fecha_cierre))}</span></div>
                        <div class="comcons-dato"><span class="comcons-dato-etiqueta">Resultados</span><span class="comcons-dato-valor">${escapeHtml(formatearFechaHora(comcon.fecha_resultados))}</span></div>
                        <div class="comcons-dato"><span class="comcons-dato-etiqueta">Pozo de premios</span><span class="comcons-dato-valor">${escapeHtml(formatearUSD(comcon.pozo_centavos))}</span></div>
                        <div class="comcons-dato"><span class="comcons-dato-etiqueta">Participantes</span><span class="comcons-dato-valor">${participantes.length}</span></div>
                        <div class="comcons-dato"><span class="comcons-dato-etiqueta">Inscripción</span><span class="comcons-dato-valor">${escapeHtml(formatearUSD(comcon.precio_inscripcion_centavos))} · ${Number(comcon.porcentaje_pozo || 0)}% al pozo</span></div>
                        ${comcon.lugar ? `<div class="comcons-dato"><span class="comcons-dato-etiqueta">Lugar</span><span class="comcons-dato-valor">${escapeHtml(comcon.lugar)}</span></div>` : ''}
                    </div>
                </div>
                ${htmlProgresoMinimo(comcon)}
                ${comcon.descripcion ? `<div class="comcons-bloque" id="comcons-descripcion"><h3>Descripción</h3><p class="comcons-texto-largo">${textoConSaltos(comcon.descripcion)}</p></div>` : ''}
                ${htmlCondicionesObrasPublico(comcon.condiciones_obras)}
                <div class="comcons-bloque comcons-premios-auto">
                    <h3>Premios</h3>
                    <p class="comcons-texto-largo">El premio es el <strong>100 % del pozo acumulado</strong> por las inscripciones verificadas y los aportes o donaciones al pozo.</p>
                    <div class="comcons-premio-auto-monto">
                        <span>Pozo actual</span>
                        <strong>${escapeHtml(formatearUSD(comcon.pozo_centavos))}</strong>
                    </div>
                </div>
                ${htmlProcesoConcurso(comcon)}
                ${(Array.isArray(comcon.donantes) && comcon.donantes.length) || Number(comcon.donantes_count || 0) > 0 ? `<div class="comcons-bloque" id="comcons-agradecimientos">
                    <h3>Agradecimientos</h3>
                    <p class="comcons-ayuda">Gracias a quienes impulsan el pozo de premios de este concurso:</p>
                    <div class="comcons-detalle-donantes">
                        ${(comcon.donantes || []).map((d) => `<button type="button" class="comcons-detalle-donante" data-comcons-ver-donantes="${escapeHtml(String(comcon.id))}"><strong>${escapeHtml(d.nombre || 'Anónimo')}</strong><span>${escapeHtml(formatearUSD(d.monto_centavos))}</span></button>`).join('')}
                    </div>
                </div>` : ''}
                ${comcon.puede_recibir_aportes ? `<div class="comcons-detalle-aporte">
                    <button type="button" class="comcons-btn comcons-btn-acento" data-comcons-aportar="${escapeHtml(String(comcon.id))}">Aportar al pozo</button>
                </div>` : ''}
                ${comcon.bases ? `<div class="comcons-bloque" id="comcons-bases"><h3>Bases del concurso</h3><p class="comcons-texto-largo">${textoConSaltos(comcon.bases)}</p></div>` : ''}
                ${(mi && mi.estado === 'pago_confirmado' && comcon.inscripcion_abierta && esArtista()) ? `
                    <section class="comcons-panel" id="comcons-panel-inscripcion">
                        <h3>Subir mi obra</h3>
                        <div class="comcons-aviso exito">Tu pago fue verificado. Ya puedes crear y enviar tu obra del concurso.</div>
                        ${htmlFormularioObra(comcon)}
                    </section>` : ''}
                ${htmlParticipantes(participantes)}
            </article>`;
        cont.innerHTML = html;
        const formPago = cont.querySelector('#comcons-form-pago');
        if (formPago) bindFormPago(formPago, comcon.id);
        const formObra = cont.querySelector('#comcons-form-obra');
        if (formObra) bindFormObra(formObra, comcon.id);
        if (opciones.enfoque === 'inscripcion') {
            const panel = cont.querySelector('#comcons-panel-inscripcion');
            if (panel && typeof panel.scrollIntoView === 'function') {
                panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        } else if (opciones.enfoque === 'bases') {
            const basesEl = cont.querySelector('#comcons-bases');
            if (basesEl && typeof basesEl.scrollIntoView === 'function') {
                basesEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        } else if (opciones.enfoque === 'descripcion') {
            const descEl = cont.querySelector('#comcons-descripcion');
            if (descEl && typeof descEl.scrollIntoView === 'function') {
                descEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        }
    } catch (e) {
        debugLog.error('Error cargando comcon:', e);
        cont.innerHTML = `<div class="comcons-aviso error">${escapeHtml(mensajeError(e, 'No se pudo cargar el concurso.'))}</div>`;
    }
}

async function irAConcurso(id) {
    // Fijar la vista ANTES de cambiar de sección: switchSection dispara
    // 'seccion-cambiada' de forma síncrona y debe cargar este concurso, no la lista.
    vista = 'detalle';
    concursoActualId = id;
    const seccion = document.getElementById('comcons');
    const visible = seccion && !seccion.classList.contains('hidden');
    if (!visible) {
        cambiarSeccion('comcons');
        return;
    }
    await renderDetalle(id);
}

// ============================================
// PESTAÑA COMCONS DEL PERFIL
// ============================================
function tarjetaPerfilPropiaHTML(r) {
    const estado = r.estado || '';
    const fase = r.comcon_fase || '';
    let extra = '';
    if (estado === 'pendiente_pago') extra = '<div class="comcons-aviso info">Tu pago está en revisión por el administrador.</div>';
    else if (estado === 'rechazada') extra = `<div class="comcons-aviso error">Pago rechazado${r.motivo_rechazo ? ': ' + escapeHtml(r.motivo_rechazo) : '.'}</div>`;
    else if (estado === 'reembolsada') {
        const reembolsado = r.pago_estado === 'reembolsado';
        extra = `<div class="comcons-aviso info">Concurso cancelado. Reembolso (100 %): ${reembolsado ? 'realizado' : 'pendiente'}.</div>`;
    } else if (estado === 'pago_confirmado') {
        if (fase === 'proximo' || fase === 'en_espera') {
            extra = '<div class="comcons-aviso advertencia">Plaza reservada con la preinscripción: podrás subir tu obra cuando abra el concurso.</div>';
        } else if (fase === 'abierto') {
            extra = '<div class="comcons-aviso advertencia">Pago verificado: te falta subir tu obra del concurso.</div>';
        } else {
            extra = '<div class="comcons-aviso info">Pago verificado.</div>';
        }
    }
    const obra = r.obra_titulo ? `
        <div class="comcons-perfil-obra">
            ${r.obra_imagen_url ? `<img src="${escapeHtml(imgUrl(r.obra_imagen_url, 160))}" alt="" loading="lazy">` : ''}
            <span>${escapeHtml(r.obra_titulo)}</span>
        </div>` : '';
    let boton = 'Ir al concurso';
    if (estado === 'pago_confirmado' && fase === 'abierto') boton = 'Subir mi obra';
    else if (estado === 'rechazada' && fase !== 'cancelado') boton = 'Reintentar pago';
    else if (estado === 'pago_confirmado') boton = 'Ver concurso';
    return `
        <div class="comcons-perfil-card">
            <div class="comcons-perfil-card-head">
                <strong>${escapeHtml(r.comcon_titulo || 'Concurso')}</strong>
                <span class="comcons-chip fase-${escapeHtml(fase)}">${escapeHtml(faseEtiqueta(fase))}</span>
            </div>
            <div class="comcons-inscripcion-estado">
                <span class="comcons-estado-pill ${escapeHtml(estado)}">${escapeHtml(estadoInscripcionEtiqueta(estado))}</span>
                <span class="comcons-chip tipo">${r.comcon_tipo === 'fisico' ? 'Físico' : 'Digital'}</span>
            </div>
            ${extra}
            ${obra}
            <div class="comcons-perfil-acciones">
                <button type="button" class="comcons-btn comcons-btn-primario comcons-btn-pequeno" data-comcons-ir="${escapeHtml(String(r.comcon_id))}">${escapeHtml(boton)}</button>
            </div>
        </div>`;
}

function tarjetaPerfilPublicaHTML(r) {
    const fase = r.comcon_fase || '';
    return `
        <div class="comcons-perfil-card">
            <div class="comcons-perfil-card-head">
                <strong>${escapeHtml(r.comcon_titulo || 'Concurso')}</strong>
                <span class="comcons-chip fase-${escapeHtml(fase)}">${escapeHtml(faseEtiqueta(fase))}</span>
            </div>
            <div class="comcons-inscripcion-estado">
                <span class="comcons-estado-pill ${escapeHtml(r.estado || '')}">${escapeHtml(estadoInscripcionEtiqueta(r.estado))}</span>
                <span class="comcons-chip tipo">${r.comcon_tipo === 'fisico' ? 'Físico' : 'Digital'}</span>
            </div>
            ${r.obra_titulo ? `
            <div class="comcons-perfil-obra">
                ${r.obra_imagen_url ? `<img src="${escapeHtml(imgUrl(r.obra_imagen_url, 160))}" alt="" loading="lazy">` : ''}
                <span>${escapeHtml(r.obra_titulo)}</span>
            </div>` : ''}
            <div class="comcons-perfil-acciones">
                <button type="button" class="comcons-btn comcons-btn-primario comcons-btn-pequeno" data-comcons-ir="${escapeHtml(String(r.comcon_id))}">Ver concurso</button>
            </div>
        </div>`;
}

async function renderPerfilComcons(contenedor, autorId) {
    if (!contenedor) return;
    contenedor.innerHTML = '<div class="comcons-cargando">Cargando Comcons…</div>';
    try {
        if (autorId) {
            const res = await apiRequest(`/comcons/artista/${encodeURIComponent(String(autorId))}`);
            const lista = (res && res.success && Array.isArray(res.participaciones)) ? res.participaciones : [];
            if (!lista.length) {
                contenedor.innerHTML = '<p style="text-align:center;color:var(--color-text-muted);padding:20px;">Este artista aún no tiene participaciones en Comcons.</p>';
                return;
            }
            contenedor.innerHTML = '<div class="comcons-perfil-lista">' + lista.map(tarjetaPerfilPublicaHTML).join('') + '</div>';
        } else {
            const res = await apiRequest('/comcons/mis-inscripciones');
            const lista = (res && res.success && Array.isArray(res.inscripciones)) ? res.inscripciones : [];
            const contadas = lista.filter((r) => ['pago_confirmado', 'completa', 'finalista', 'ganadora'].includes(r.estado)).length;
            if (artistaActual) {
                artistaActual.comcons = contadas;
                try { localStorage.setItem('artistaData', JSON.stringify(artistaActual)); } catch (e) { /* noop */ }
            }
            const stat = document.getElementById('stats-comcons');
            if (stat) stat.textContent = String(contadas);
            if (!lista.length) {
                contenedor.innerHTML = '<p style="text-align:center;color:var(--color-text-muted);padding:20px;">Aún no participas en ningún Comcon.</p>';
                return;
            }
            contenedor.innerHTML = '<div class="comcons-perfil-lista">' + lista.map(tarjetaPerfilPropiaHTML).join('') + '</div>';
        }
    } catch (e) {
        contenedor.innerHTML = `<p style="text-align:center;color:var(--color-danger);padding:20px;">${escapeHtml(mensajeError(e, 'No se pudieron cargar los Comcons.'))}</p>`;
    }
}

// ============================================
// PANEL DE ADMINISTRACIÓN
// ============================================
function mostrarAvisoAdmin(cont, texto, tipo) {
    if (!cont) return;
    let el = cont.querySelector('.comcons-aviso-global');
    if (!el) {
        el = document.createElement('div');
        el.className = 'comcons-aviso-global';
        cont.insertBefore(el, cont.firstChild);
    }
    el.innerHTML = `<div class="comcons-aviso ${tipo || 'info'}">${escapeHtml(texto)}</div>`;
}

function renderAdmin() {
    document.body.classList.remove('comcons-admin-en-formulario');
    document.body.classList.remove('comcons-admin-concursos');
    cancelarPreloaderComcons();
    pintarTabsAdmin();
    marcarModoCarruselComcons(false);
    vista = 'admin';
    actualizarBotonAdmin();
    const cont = document.getElementById('comcons-vista');
    if (!cont) return;
    cont.innerHTML = `
        <div class="comcons-admin">
            <div id="comcons-admin-contenido"><div class="comcons-cargando">Cargando…</div></div>
        </div>`;
    cargarAdminPestana();
}

async function cargarAdminPestana() {
    if (adminPestana === 'config') return cargarAdminConfig();
    return cargarAdminConcursos();
}

async function cargarAdminConcursos() {
    const cont = document.getElementById('comcons-admin-contenido');
    if (!cont) return;
    cont.innerHTML = htmlCargandoPuntos('Cargando concursos');
    try {
        const res = await apiRequest('/api/admin/comcons');
        if (!res || !res.success) throw new Error('No se pudieron cargar los concursos.');
        adminConcursosCache = Array.isArray(res.comcons) ? res.comcons : [];
        pintarAdminConcursos(cont);
    } catch (e) {
        cont.innerHTML = `<div class="comcons-aviso error">${escapeHtml(mensajeError(e))}</div>`;
    }
}

function iconoAdminAccion(tipo) {
    const svg = (inner) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
    switch (tipo) {
        case 'editar':
            return svg('<path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"></path>');
        case 'pagos':
            return svg('<rect x="2.5" y="5" width="19" height="14" rx="2.5"></rect><path d="M2.5 10h19"></path>');
        case 'publicar':
            return svg('<circle cx="12" cy="12" r="9"></circle><path d="m8.5 12.5 2.4 2.4 4.6-5"></path>');
        case 'cerrar':
            return svg('<rect x="5" y="11" width="14" height="9" rx="2"></rect><path d="M8 11V8a4 4 0 0 1 8 0v3"></path>');
        case 'finalizar':
            return svg('<path d="M5 21V4"></path><path d="M5 4h12l-2 4 2 4H5"></path>');
        case 'cancelar':
            return svg('<circle cx="12" cy="12" r="9"></circle><path d="m9 9 6 6"></path><path d="m15 9-6 6"></path>');
        case 'eliminar':
            return svg('<path d="M4 7h16"></path><path d="M9 7V4h6v3"></path><path d="M6 7l1 13h10l1-13"></path><path d="M10 11v6M14 11v6"></path>');
        case 'archivar':
            return svg('<rect x="3" y="4" width="18" height="4" rx="1"></rect><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8"></path><path d="M10 12h4"></path>');
        case 'desarchivar':
            return svg('<rect x="3" y="4" width="18" height="4" rx="1"></rect><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8"></path><path d="M12 17v-5"></path><path d="m9.5 14.5 2.5-2.5 2.5 2.5"></path>');
        default:
            return '';
    }
}

function botonAccionAdmin(icono, textoHtml, attrs, extra, titulo, ayuda) {
    const tituloPlano = titulo || textoHtml.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    const etiqueta = textoHtml.replace(/<[^>]*>/g, '').trim();
    return `<div class="comcons-admin-dock-item">
        <button type="button" class="comcons-btn comcons-btn-pequeno comcons-admin-dock-btn ${extra || ''}" ${attrs} title="${escapeHtml(tituloPlano)}" aria-label="${escapeHtml(tituloPlano)}" data-ayuda-titulo="${escapeHtml(tituloPlano)}" data-ayuda="${escapeHtml(ayuda || etiqueta)}"><span class="comcons-admin-accion-icono" aria-hidden="true">${iconoAdminAccion(icono)}</span><span class="comcons-admin-accion-texto">${textoHtml}</span></button>
    </div>`;
}

function formatearFechaHoraCompacta(valor) {
    if (!valor) return '—';
    const d = new Date(valor);
    if (isNaN(d.getTime())) return String(valor);
    const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    let h = d.getHours();
    const sufijo = h >= 12 ? 'p. m.' : 'a. m.';
    h = h % 12 || 12;
    const min = String(d.getMinutes()).padStart(2, '0');
    return d.getDate() + ' ' + meses[d.getMonth()] + ' ' + String(d.getFullYear()).slice(-2) + ' · ' + h + ':' + min + ' ' + sufijo;
}

function datoInscripcionHTML(etiqueta, valor, claseExtra) {
    if (valor === null || valor === undefined) return '';
    const txt = String(valor);
    if (!txt || txt === '—') return '';
    return `<div class="comcons-insc-dato${claseExtra ? ' ' + claseExtra : ''}">
        <span class="comcons-insc-dato-etiqueta">${escapeHtml(etiqueta)}</span>
        <strong class="comcons-insc-dato-valor">${txt}</strong>
    </div>`;
}

function grupoInscripcion(i) {
    const pe = String((i && i.pago_estado) || '');
    const es = String((i && i.estado) || '');
    if (pe === 'reembolso_pendiente' || pe === 'reembolsado' || es === 'reembolsada') return 'reembolsos';
    if (pe === 'rechazado' || es === 'rechazada') return 'rechazados';
    if (pe === 'verificado' || ['pago_confirmado', 'completa', 'finalista', 'ganadora'].includes(es)) return 'verificados';
    return 'pendientes';
}

let adminComprobanteKeyHandler = null;

function cerrarVisorComprobanteAdmin() {
    const overlay = document.getElementById('comcons-admin-comprobante-overlay');
    if (overlay) overlay.remove();
    if (adminComprobanteKeyHandler) {
        document.removeEventListener('keydown', adminComprobanteKeyHandler);
        adminComprobanteKeyHandler = null;
    }
}

function abrirVisorComprobanteAdmin(url, titulo) {
    if (!url) return;
    cerrarVisorComprobanteAdmin();
    const t = titulo || 'Comprobante de pago';
    const overlay = document.createElement('div');
    overlay.id = 'comcons-admin-comprobante-overlay';
    overlay.className = 'comcons-admin-comprobante-overlay';
    overlay.innerHTML = `
        <div class="comcons-admin-comprobante-visor" role="dialog" aria-modal="true" aria-label="${escapeHtml(t)}">
            <div class="comcons-admin-comprobante-head">
                <span>${escapeHtml(t)}</span>
                <button type="button" class="comcons-admin-comprobante-cerrar" data-comprobante-cerrar aria-label="Cerrar visor">✕</button>
            </div>
            <div class="comcons-admin-comprobante-img-wrap">
                <img src="${escapeHtml(String(url))}" alt="${escapeHtml(t)}" loading="eager" decoding="async">
            </div>
        </div>`;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', (ev) => {
        if (ev.target === overlay || (ev.target instanceof Element && ev.target.closest('[data-comprobante-cerrar]'))) {
            cerrarVisorComprobanteAdmin();
        }
    });
    adminComprobanteKeyHandler = (ev) => {
        if (ev.key === 'Escape') {
            ev.preventDefault();
            cerrarVisorComprobanteAdmin();
        }
    };
    document.addEventListener('keydown', adminComprobanteKeyHandler);
}

function htmlComprobanteAdmin(url, titulo) {
    if (!url) return '';
    const t = titulo || 'Comprobante de pago';
    return `<div class="comcons-insc-comprobante">
        <span class="comcons-insc-seccion-titulo">${escapeHtml(t)}</span>
        <div class="comcons-insc-comprobante-fila">
            <button type="button" class="comcons-insc-comprobante-mini" data-admin-ver-comprobante data-url="${escapeHtml(String(url))}" data-titulo="${escapeHtml(t)}" aria-label="Ver ${escapeHtml(t.toLowerCase())} en grande">
                <img src="${escapeHtml(imgUrl(url, 300))}" alt="${escapeHtml(t)}" loading="lazy" decoding="async">
            </button>
            <button type="button" class="comcons-insc-comprobante-btn" data-admin-ver-comprobante data-url="${escapeHtml(String(url))}" data-titulo="${escapeHtml(t)}" aria-label="Ver ${escapeHtml(t.toLowerCase())} en grande" title="Ver en grande">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.2-3.2"></path><path d="M11 8v6M8 11h6"></path></svg>
            </button>
        </div>
    </div>`;
}

function htmlCeldaComprobanteAdmin(url, titulo, claseExtra) {
    if (!url) return '';
    const t = titulo || 'Comprobante';
    const urlEsc = escapeHtml(String(url));
    const tituloEsc = escapeHtml(t);
    const aria = escapeHtml(t.toLowerCase());
    return `<div class="comcons-insc-dato comcons-insc-dato-comprobante${claseExtra ? ' ' + claseExtra : ''}">
        <div class="comcons-insc-comprobante-celda">
            <button type="button" class="comcons-insc-comprobante-mini" data-admin-ver-comprobante data-url="${urlEsc}" data-titulo="${tituloEsc}" aria-label="Ver ${aria} en grande">
                <img src="${escapeHtml(imgUrl(url, 300))}" alt="${escapeHtml(t)}" loading="lazy" decoding="async">
                <span class="comcons-insc-comprobante-capa" aria-hidden="true">Comprobante</span>
            </button>
            <button type="button" class="comcons-insc-comprobante-zoom" data-admin-ver-comprobante data-url="${urlEsc}" data-titulo="${tituloEsc}" aria-label="Ver ${aria} en grande" title="Ver en grande">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.2-3.2"></path><path d="M11 8v6M8 11h6"></path></svg>
            </button>
        </div>
    </div>`;
}

function htmlInscripcionAcordeon(i, concursoId) {
    const grupo = grupoInscripcion(i);
    const panelId = `comcons-insc-panel-${concursoId}-${i.id}`;
    const nombre = i.nombre_artista || 'Artista';
    const inicial = nombre.trim().charAt(0).toUpperCase() || '?';
    const avatar = i.foto_perfil
        ? `<img src="${escapeHtml(imgUrl(i.foto_perfil, 96))}" alt="" loading="lazy" decoding="async">`
        : `<span>${escapeHtml(inicial)}</span>`;
    const chipClase = grupo === 'verificados' ? 'fase-abierto' : grupo === 'pendientes' ? 'fase-en_juicio' : grupo === 'rechazados' ? 'fase-cancelado' : 'fase-borrador';
    const chipTexto = grupo === 'verificados' ? 'Verificado' : grupo === 'pendientes' ? 'Por verificar' : grupo === 'rechazados' ? 'Rechazado' : (i.pago_estado === 'reembolso_pendiente' ? 'Reembolso pendiente' : 'Reembolsado');

    const datosArtista = [
        datoInscripcionHTML('Nombre artístico', escapeHtml(nombre)),
        datoInscripcionHTML('Nombre real', i.nombre_real ? escapeHtml(i.nombre_real) : ''),
        datoInscripcionHTML('Correo', i.email ? escapeHtml(i.email) : ''),
        datoInscripcionHTML('Teléfono', i.telefono ? escapeHtml(i.telefono) : ''),
        datoInscripcionHTML('País', i.pais ? escapeHtml(i.pais) : ''),
        datoInscripcionHTML('Ciudad', i.ciudad ? escapeHtml(i.ciudad) : '')
    ].filter(Boolean).join('');

    const filaInscripcion = [
        datoInscripcionHTML('Estado', escapeHtml(estadoInscripcionEtiqueta(i.estado).split(' · ')[0])),
        datoInscripcionHTML('Fecha de inscripción', i.created_at ? escapeHtml(formatearFechaHoraCompacta(i.created_at)) : ''),
        datoInscripcionHTML('Pago confirmado', i.fecha_pago_confirmado ? escapeHtml(formatearFechaHoraCompacta(i.fecha_pago_confirmado)) : '')
    ].filter(Boolean).join('');
    const datosInscResto = [
        datoInscripcionHTML('Obra enviada', i.fecha_obra_enviada ? escapeHtml(formatearFechaHoraCompacta(i.fecha_obra_enviada)) : '')
    ].filter(Boolean).join('');
    const datosInsc = (filaInscripcion ? `<div class="comcons-insc-dato-par comcons-insc-dato-par-tres">${filaInscripcion}</div>` : '') + datosInscResto;

    const hayPago = !!(i.pago_id || i.metodo || i.pago_estado || i.referencia || i.comprobante_url);
    let datosPago = '';
    if (hayPago) {
        const filaPrincipal = [
            datoInscripcionHTML('Estado del pago', i.pago_estado ? escapeHtml(pagoEstadoEtiqueta(i.pago_estado)) : ''),
            datoInscripcionHTML('Método', i.metodo ? escapeHtml(metodoEtiqueta(i.metodo)) : ''),
            datoInscripcionHTML('Referencia', i.referencia ? escapeHtml(i.referencia) : '')
        ].filter(Boolean).join('');
        const esReembolso = i.pago_estado === 'reembolso_pendiente' || i.pago_estado === 'reembolsado' || i.estado === 'reembolsada' || !!i.reembolsado_en;
        const resto = [
            datoInscripcionHTML('Monto enviado', i.monto_recibido ? escapeHtml(String(i.monto_recibido) + (i.moneda ? ' ' + i.moneda : '')) : ''),
            datoInscripcionHTML('Fecha del pago', i.fecha_pago_real ? escapeHtml(formatearFechaCorta(String(i.fecha_pago_real).slice(0, 10))) : (i.metodo ? 'Sin fecha' : '')),
            datoInscripcionHTML('Tasa', i.tasa_cambio ? escapeHtml(String(i.tasa_cambio) + ' Bs/USD') : ''),
            datoInscripcionHTML('Monto USD', i.monto_usd_centavos != null ? escapeHtml(formatearUSD(i.monto_usd_centavos)) : ''),
            datoInscripcionHTML('Al pozo', i.parte_pozo_centavos != null ? escapeHtml(formatearUSD(i.parte_pozo_centavos)) : ''),
            datoInscripcionHTML('A la plataforma', i.parte_plataforma_centavos != null ? escapeHtml(formatearUSD(i.parte_plataforma_centavos)) : ''),
            datoInscripcionHTML('Banco origen', i.banco_origen ? escapeHtml(i.banco_origen) : ''),
            datoInscripcionHTML('Teléfono origen', i.telefono_origen ? escapeHtml(i.telefono_origen) : ''),
            datoInscripcionHTML('Cuenta origen', i.cuenta_origen ? escapeHtml(i.cuenta_origen) : ''),
            datoInscripcionHTML('Enviado', i.pago_creado_en ? escapeHtml(formatearFechaHoraCompacta(i.pago_creado_en)) : ''),
            datoInscripcionHTML('Revisado', i.verificado_en ? escapeHtml(formatearFechaHoraCompacta(i.verificado_en)) : ''),
            datoInscripcionHTML('Reembolsado', i.reembolsado_en ? escapeHtml(formatearFechaHoraCompacta(i.reembolsado_en)) : ''),
            esReembolso ? datoInscripcionHTML('Referencia reembolso', i.reembolso_referencia ? escapeHtml(i.reembolso_referencia) : 'Sin referencia') : '',
            datoInscripcionHTML('Monto a reembolsar', i.pago_estado === 'reembolso_pendiente' && i.monto_usd_centavos != null ? escapeHtml(formatearUSD(i.monto_usd_centavos)) : '')
        ].filter(Boolean);
        if (i.comprobante_url) {
            const anchoCompleto = resto.length % 2 === 0;
            resto.push(htmlCeldaComprobanteAdmin(i.comprobante_url, 'Comprobante de pago', anchoCompleto ? 'comcons-insc-dato-comprobante-ancho' : ''));
        }
        datosPago = `<div class="comcons-insc-dato-par comcons-insc-dato-par-tres">${filaPrincipal}</div>${resto.join('')}`;
    }

    const motivo = i.motivo_rechazo || i.pago_motivo_rechazo;
    const obra = i.obra_titulo ? `<div class="comcons-insc-obra">
        ${i.obra_imagen_url ? `<img src="${escapeHtml(imgUrl(i.obra_imagen_url, 240))}" alt="" loading="lazy">` : ''}
        <div class="comcons-insc-obra-info">
            <span class="comcons-insc-seccion-titulo">Obra enviada</span>
            <strong>${escapeHtml(i.obra_titulo)}</strong>
            ${i.obra_status ? `<span class="comcons-insc-obra-estado">${escapeHtml(i.obra_status)}</span>` : ''}
        </div>
    </div>` : '';

    const botones = [];
    if (i.pago_estado === 'pendiente') {
        botones.push(`<button type="button" class="comcons-btn comcons-btn-acento comcons-btn-pequeno" data-insc-verificar="${i.id}">Verificar pago</button>`);
        botones.push(`<button type="button" class="comcons-btn comcons-btn-peligro comcons-btn-pequeno" data-insc-rechazar="${i.id}">Rechazar</button>`);
    } else if (i.pago_estado === 'reembolso_pendiente') {
        botones.push(`<button type="button" class="comcons-btn comcons-btn-primario comcons-btn-pequeno" data-insc-reembolsado="${i.id}">Marcar reembolsado</button>`);
    }

    return `
        <div class="comcons-insc-acordeon" data-insc-card="${i.id}">
            <button type="button" class="comcons-insc-head" data-insc-acordeon="${i.id}" aria-expanded="false" aria-controls="${panelId}">
                <span class="comcons-insc-avatar" aria-hidden="true">${avatar}</span>
                <span class="comcons-insc-resumen">
                    <strong>${escapeHtml(nombre)}</strong>
                    <span>${escapeHtml(i.email || 'Sin correo')}</span>
                </span>
                <span class="comcons-insc-chip"><span class="comcons-chip ${chipClase}">${chipTexto}</span></span>
                <span class="comcons-insc-flecha" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg></span>
            </button>
            <div class="comcons-insc-panel" id="${panelId}" hidden>
                <div class="comcons-insc-seccion">
                    <span class="comcons-insc-seccion-titulo">Datos del artista</span>
                    <div class="comcons-insc-datos">${datosArtista}</div>
                </div>
                <div class="comcons-insc-seccion">
                    <span class="comcons-insc-seccion-titulo">Inscripción</span>
                    <div class="comcons-insc-datos">${datosInsc}</div>
                </div>
                ${datosPago ? `<div class="comcons-insc-seccion">
                    <span class="comcons-insc-seccion-titulo">Pago</span>
                    <div class="comcons-insc-datos">${datosPago}</div>
                </div>` : ''}
                ${motivo ? `<div class="comcons-aviso error">Motivo del rechazo: ${escapeHtml(motivo)}</div>` : ''}
                ${obra}
                ${botones.length ? `<div class="comcons-insc-acciones">${botones.join('')}</div>` : ''}
            </div>
        </div>`;
}

async function cargarInscripcionesAcordeon(concursoId, cont) {
    const contInsc = cont && cont.querySelector(`[data-admin-inscripciones="${concursoId}"]`);
    if (!contInsc) return;
    contInsc.innerHTML = '<div class="comcons-cargando">Cargando inscripciones…</div>';
    let res;
    try {
        res = await apiRequest(`/api/admin/comcons/${concursoId}/inscripciones`);
    } catch (e) {
        contInsc.innerHTML = `<div class="comcons-aviso error">${escapeHtml(mensajeError(e, 'No se pudieron cargar las inscripciones.'))}</div>`;
        return;
    }
    if (!res || !res.success) {
        contInsc.innerHTML = '<div class="comcons-aviso error">No se pudieron cargar las inscripciones.</div>';
        return;
    }
    const inscripciones = Array.isArray(res.inscripciones) ? res.inscripciones : [];
    if (!inscripciones.length) {
        contInsc.innerHTML = '<div class="comcons-insc-vacio">Aún no hay personas inscritas en este concurso.</div>';
        return;
    }
    const grupos = [
        { id: 'verificados', titulo: 'Participantes verificados', items: [] },
        { id: 'pendientes', titulo: 'Participantes por verificar', items: [] },
        { id: 'rechazados', titulo: 'Participantes rechazados', items: [] },
        { id: 'reembolsos', titulo: 'Reembolsos de participantes', items: [] }
    ];
    const porId = {};
    grupos.forEach((g) => { porId[g.id] = g; });
    inscripciones.forEach((i) => {
        const g = grupoInscripcion(i);
        (porId[g] || porId.pendientes).items.push(i);
    });
    let html = '';
    grupos.forEach((g) => {
        if (!g.items.length) return;
        html += `<div class="comcons-insc-grupo grupo-${g.id}">
            <div class="comcons-insc-grupo-head">
                <span class="comcons-insc-grupo-punto" aria-hidden="true"></span>
                <span>${g.titulo}</span>
                <span class="comcons-insc-grupo-count">${g.items.length}</span>
            </div>
            <div class="comcons-insc-lista">${g.items.map((i) => htmlInscripcionAcordeon(i, concursoId)).join('')}</div>
        </div>`;
    });
    contInsc.innerHTML = html;

    contInsc.querySelectorAll('[data-insc-acordeon]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const card = btn.closest('.comcons-insc-acordeon');
            if (!card) return;
            const panel = card.querySelector('.comcons-insc-panel');
            const abriendo = !card.classList.contains('abierto');
            card.classList.toggle('abierto', abriendo);
            if (panel) panel.hidden = !abriendo;
            btn.setAttribute('aria-expanded', String(abriendo));
        });
    });

    const recargar = async (texto) => {
        adminAviso = { texto, tipo: 'exito' };
        await cargarAdminConcursos();
    };
    contInsc.querySelectorAll('[data-insc-verificar]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const id = btn.getAttribute('data-insc-verificar');
            if (!window.confirm('¿Confirmas que este pago es válido? Se sumará la parte correspondiente al pozo y la inscripción quedará confirmada.')) return;
            btn.disabled = true;
            try {
                await apiRequest(`/api/admin/comcons/inscripciones/${id}/verificar`, {
                    method: 'POST',
                    body: JSON.stringify({ decision: 'verificar' })
                });
                await recargar('Pago verificado.');
            } catch (e) {
                window.alert(mensajeError(e, 'No se pudo verificar el pago.'));
                btn.disabled = false;
            }
        });
    });
    contInsc.querySelectorAll('[data-insc-rechazar]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const id = btn.getAttribute('data-insc-rechazar');
            const motivo = window.prompt('Motivo del rechazo (opcional):');
            if (motivo === null) return;
            btn.disabled = true;
            try {
                await apiRequest(`/api/admin/comcons/inscripciones/${id}/verificar`, {
                    method: 'POST',
                    body: JSON.stringify({ decision: 'rechazar', motivo })
                });
                await recargar('Pago rechazado.');
            } catch (e) {
                window.alert(mensajeError(e, 'No se pudo rechazar el pago.'));
                btn.disabled = false;
            }
        });
    });
    contInsc.querySelectorAll('[data-insc-reembolsado]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const id = btn.getAttribute('data-insc-reembolsado');
            const referencia = window.prompt('Referencia del reembolso (opcional):');
            if (referencia === null) return;
            if (!window.confirm('¿Confirmas que ya enviaste el reembolso del 100 % a este artista?')) return;
            btn.disabled = true;
            try {
                await apiRequest(`/api/admin/comcons/inscripciones/${id}/reembolso`, {
                    method: 'POST',
                    body: JSON.stringify({ referencia })
                });
                await recargar('Reembolso marcado como realizado.');
            } catch (e) {
                window.alert(mensajeError(e, 'No se pudo marcar el reembolso.'));
                btn.disabled = false;
            }
        });
    });
}

function grupoDonacion(d) {
    if (!d) return 'pendientes';
    if (d.estado === 'pendiente') return 'pendientes';
    if (d.estado === 'verificado') return 'verificados';
    if (d.estado === 'rechazado') return 'rechazados';
    return 'reembolsos';
}

function htmlDonacionAcordeon(d, concursoId) {
    const grupo = grupoDonacion(d);
    const panelId = `comcons-dona-panel-${concursoId}-${d.id}`;
    const anonimo = !!Number(d.anonimo);
    const nombrePublico = anonimo ? 'Anónimo' : (d.nombre_artista || d.nombre_real || 'Usuario');
    const chipClase = grupo === 'verificados' ? 'fase-abierto' : grupo === 'pendientes' ? 'fase-en_juicio' : grupo === 'rechazados' ? 'fase-cancelado' : 'fase-borrador';
    const chipTexto = grupo === 'verificados' ? 'Verificado' : grupo === 'pendientes' ? 'Por verificar' : grupo === 'rechazados' ? 'Rechazado' : (d.estado === 'reembolso_pendiente' ? 'Reembolso pendiente' : 'Reembolsado');

    const datosDonante = [
        datoInscripcionHTML('Nombre artístico', escapeHtml(d.nombre_artista || '')),
        datoInscripcionHTML('Nombre real', d.nombre_real ? escapeHtml(d.nombre_real) : ''),
        datoInscripcionHTML('Correo', d.email ? escapeHtml(d.email) : ''),
        datoInscripcionHTML('En agradecimientos', anonimo ? 'Como Anónimo' : 'Con su nombre')
    ].filter(Boolean).join('');

    const datosAporte = [
        datoInscripcionHTML('Estado', escapeHtml(chipTexto)),
        datoInscripcionHTML('Monto del aporte', d.monto_usd_centavos != null ? escapeHtml(formatearUSD(d.monto_usd_centavos)) : ''),
        datoInscripcionHTML('Método', d.metodo ? escapeHtml(metodoEtiqueta(d.metodo)) : ''),
        datoInscripcionHTML('Referencia', d.referencia ? escapeHtml(d.referencia) : ''),
        datoInscripcionHTML('Monto enviado', d.monto_recibido ? escapeHtml(String(d.monto_recibido) + (d.moneda ? ' ' + d.moneda : '')) : ''),
        datoInscripcionHTML('Tasa', d.tasa_cambio ? escapeHtml(String(d.tasa_cambio) + ' Bs/USD') : ''),
        datoInscripcionHTML('Fecha del aporte', d.fecha_pago_real ? escapeHtml(formatearFechaCorta(String(d.fecha_pago_real).slice(0, 10))) : ''),
        datoInscripcionHTML('Banco origen', d.banco_origen ? escapeHtml(d.banco_origen) : ''),
        datoInscripcionHTML('Teléfono origen', d.telefono_origen ? escapeHtml(d.telefono_origen) : ''),
        datoInscripcionHTML('Cuenta origen', d.cuenta_origen ? escapeHtml(d.cuenta_origen) : ''),
        datoInscripcionHTML('Enviado', d.created_at ? escapeHtml(formatearFechaHoraCompacta(d.created_at)) : ''),
        datoInscripcionHTML('Revisado', d.verificado_en ? escapeHtml(formatearFechaHoraCompacta(d.verificado_en)) : ''),
        datoInscripcionHTML('Reembolsado', d.reembolsado_en ? escapeHtml(formatearFechaHoraCompacta(d.reembolsado_en)) : ''),
        datoInscripcionHTML('Referencia reembolso', d.reembolso_referencia ? escapeHtml(d.reembolso_referencia) : '')
    ].filter(Boolean).join('');
    const datosAporteHTML = datosAporte + (d.bases_version ? `<div class="comcons-insc-dato-par">${
        datoInscripcionHTML('Bases aceptadas', 'v' + escapeHtml(String(d.bases_version)) + (d.bases_aceptadas_en ? ' · ' + escapeHtml(formatearFechaHoraCompacta(d.bases_aceptadas_en)) : ''))
    }${htmlCeldaComprobanteAdmin(d.comprobante_url, 'Comprobante')}</div>` : '');

    const comprobante = d.bases_version ? '' : htmlComprobanteAdmin(d.comprobante_url, 'Comprobante del aporte');

    const botones = [];
    if (d.estado === 'pendiente') {
        botones.push(`<button type="button" class="comcons-btn comcons-btn-acento comcons-btn-pequeno" data-dona-verificar="${d.id}">Verificar aporte</button>`);
        botones.push(`<button type="button" class="comcons-btn comcons-btn-peligro comcons-btn-pequeno" data-dona-rechazar="${d.id}">Rechazar</button>`);
    } else if (d.estado === 'reembolso_pendiente') {
        botones.push(`<button type="button" class="comcons-btn comcons-btn-primario comcons-btn-pequeno" data-dona-reembolsado="${d.id}">Marcar reembolsado</button>`);
    }

    return `
        <div class="comcons-insc-acordeon comcons-dona-acordeon" data-dona-card="${d.id}">
            <button type="button" class="comcons-insc-head" data-dona-acordeon="${d.id}" aria-expanded="false" aria-controls="${panelId}">
                <span class="comcons-insc-avatar comcons-dona-avatar" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-4.35-9.33-8.1C.9 9.9 2.17 5.6 5.9 4.74c2.02-.46 4 .31 5.26 1.86l.84 1.03.84-1.03c1.26-1.55 3.24-2.32 5.26-1.86 3.73.86 5 5.16 3.23 8.16C19 16.65 12 21 12 21Z"></path></svg>
                </span>
                <span class="comcons-insc-resumen">
                    <strong>${escapeHtml(nombrePublico)}</strong>
                    <span>${escapeHtml(d.email || 'Sin correo')} · ${escapeHtml(formatearUSD(d.monto_usd_centavos))}</span>
                </span>
                <span class="comcons-insc-chip"><span class="comcons-chip ${chipClase}">${chipTexto}</span></span>
                <span class="comcons-insc-flecha" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg></span>
            </button>
            <div class="comcons-insc-panel" id="${panelId}" hidden>
                <div class="comcons-insc-seccion">
                    <span class="comcons-insc-seccion-titulo">Donante</span>
                    <div class="comcons-insc-datos">${datosDonante}</div>
                </div>
                <div class="comcons-insc-seccion">
                    <span class="comcons-insc-seccion-titulo">Aporte al pozo</span>
                    <div class="comcons-insc-datos">${datosAporteHTML}</div>
                </div>
                ${d.motivo_rechazo ? `<div class="comcons-aviso error">Motivo del rechazo: ${escapeHtml(d.motivo_rechazo)}</div>` : ''}
                ${comprobante}
                ${botones.length ? `<div class="comcons-insc-acciones">${botones.join('')}</div>` : ''}
            </div>
        </div>`;
}

async function cargarDonacionesAcordeon(concursoId, cont) {
    const contDon = cont && cont.querySelector(`[data-admin-donaciones="${concursoId}"]`);
    if (!contDon) return;
    contDon.innerHTML = '<div class="comcons-cargando">Cargando aportes al pozo…</div>';
    let res;
    try {
        res = await apiRequest(`/api/admin/comcons/${concursoId}/donaciones`);
    } catch (e) {
        contDon.innerHTML = `<div class="comcons-aviso error">${escapeHtml(mensajeError(e, 'No se pudieron cargar los aportes.'))}</div>`;
        return;
    }
    if (!res || !res.success) {
        contDon.innerHTML = '<div class="comcons-aviso error">No se pudieron cargar los aportes.</div>';
        return;
    }
    const donaciones = Array.isArray(res.donaciones) ? res.donaciones : [];
    if (!donaciones.length) {
        contDon.innerHTML = '';
        return;
    }
    const grupos = [
        { id: 'verificados', titulo: 'Aportes verificados', items: [] },
        { id: 'pendientes', titulo: 'Aportes por verificar', items: [] },
        { id: 'rechazados', titulo: 'Aportes rechazados', items: [] },
        { id: 'reembolsos', titulo: 'Reembolsos de aportes', items: [] }
    ];
    const porId = {};
    grupos.forEach((g) => { porId[g.id] = g; });
    donaciones.forEach((d) => {
        const g = grupoDonacion(d);
        (porId[g] || porId.pendientes).items.push(d);
    });
    let html = '';
    grupos.forEach((g) => {
        if (!g.items.length) return;
        html += `<div class="comcons-insc-grupo grupo-${g.id}">
            <div class="comcons-insc-grupo-head">
                <span class="comcons-insc-grupo-punto" aria-hidden="true"></span>
                <span>${g.titulo}</span>
                <span class="comcons-insc-grupo-count">${g.items.length}</span>
            </div>
            <div class="comcons-insc-lista">${g.items.map((d) => htmlDonacionAcordeon(d, concursoId)).join('')}</div>
        </div>`;
    });
    contDon.innerHTML = html;
    contDon.querySelectorAll('[data-dona-acordeon]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const card = btn.closest('.comcons-dona-acordeon');
            if (!card) return;
            const panel = card.querySelector('.comcons-insc-panel');
            const abriendo = !card.classList.contains('abierto');
            card.classList.toggle('abierto', abriendo);
            if (panel) panel.hidden = !abriendo;
            btn.setAttribute('aria-expanded', String(abriendo));
        });
    });
    const recargar = async (texto) => {
        adminAviso = { texto, tipo: 'exito' };
        await cargarAdminConcursos();
    };
    contDon.querySelectorAll('[data-dona-verificar]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const id = btn.getAttribute('data-dona-verificar');
            if (!window.confirm('¿Confirmas que este aporte es válido? Se sumará el 100 % al pozo de premios del concurso.')) return;
            btn.disabled = true;
            try {
                await apiRequest(`/api/admin/comcons/donaciones/${id}/verificar`, {
                    method: 'POST',
                    body: JSON.stringify({ decision: 'verificar' })
                });
                await recargar('Aporte verificado y sumado al pozo.');
            } catch (e) {
                window.alert(mensajeError(e, 'No se pudo verificar el aporte.'));
                btn.disabled = false;
            }
        });
    });
    contDon.querySelectorAll('[data-dona-rechazar]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const id = btn.getAttribute('data-dona-rechazar');
            const motivo = window.prompt('Motivo del rechazo (opcional):');
            if (motivo === null) return;
            btn.disabled = true;
            try {
                await apiRequest(`/api/admin/comcons/donaciones/${id}/verificar`, {
                    method: 'POST',
                    body: JSON.stringify({ decision: 'rechazar', motivo })
                });
                await recargar('Aporte rechazado.');
            } catch (e) {
                window.alert(mensajeError(e, 'No se pudo rechazar el aporte.'));
                btn.disabled = false;
            }
        });
    });
    contDon.querySelectorAll('[data-dona-reembolsado]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const id = btn.getAttribute('data-dona-reembolsado');
            const referencia = window.prompt('Referencia del reembolso (opcional):');
            if (referencia === null) return;
            if (!window.confirm('¿Confirmas que ya enviaste el reembolso del 100 % de este aporte?')) return;
            btn.disabled = true;
            try {
                await apiRequest(`/api/admin/comcons/donaciones/${id}/reembolso`, {
                    method: 'POST',
                    body: JSON.stringify({ referencia })
                });
                await recargar('Reembolso del aporte marcado como realizado.');
            } catch (e) {
                window.alert(mensajeError(e, 'No se pudo marcar el reembolso del aporte.'));
                btn.disabled = false;
            }
        });
    });
}

function accionesAdminConcurso(c) {
    const acciones = [];
    if (c.estado !== 'cancelado') {
        acciones.push(botonAccionAdmin('editar', 'Editar', `data-admin-editar="${c.id}"`, 'comcons-btn-secundario', 'Editar concurso', 'Abre el formulario para modificar el título, descripción, condiciones, fechas, portada, configuración de pago y bases del concurso.'));
    }
    if (c.estado === 'borrador') acciones.push(botonAccionAdmin('publicar', 'Publicar', `data-admin-estado="${c.id}" data-estado="publicado"`, 'comcons-btn-acento', 'Publicar concurso', 'Hace visible el concurso en la sección pública de Comcons para que los artistas puedan verlo e inscribirse.'));
    if (c.estado === 'publicado') acciones.push(botonAccionAdmin('cerrar', 'Cerrar', `data-admin-estado="${c.id}" data-estado="cerrado"`, 'comcons-btn-secundario', 'Cerrar inscripciones', 'Cierra las inscripciones del concurso. Los artistas ya no podrán inscribirse ni enviar nuevas obras.'));
    if (c.estado === 'cerrado') acciones.push(botonAccionAdmin('finalizar', 'Finalizar', `data-admin-estado="${c.id}" data-estado="finalizado"`, 'comcons-btn-acento', 'Finalizar concurso', 'Marca el concurso como finalizado y deja cerrado el proceso para los participantes.'));
    if (c.estado !== 'cancelado' && c.estado !== 'finalizado') {
        const cancelConReembolso = Number(c.preinscritos_count || 0) > 0;
        acciones.push(botonAccionAdmin(
            'cancelar', 'Cancelar', `data-admin-cancelar="${c.id}"`, 'comcons-btn-peligro',
            cancelConReembolso ? 'Cancelar y reembolsar' : 'Cancelar concurso',
            cancelConReembolso
                ? 'Cancela el concurso. Los pagos y aportes verificados quedarán pendientes de reembolso del 100 % y el pozo se revertirá.'
                : 'Cancela el concurso de forma permanente. Esta acción no se puede deshacer.'
        ));
    }
    if (c.estado === 'finalizado' || c.estado === 'cancelado') {
        if (Number(c.archivado)) {
            acciones.push(botonAccionAdmin('desarchivar', 'Desarchivar', `data-admin-archivar="${c.id}" data-archivar="0"`, 'comcons-btn-secundario', 'Desarchivar concurso', 'Devuelve el concurso a su sección de historial para que vuelva a estar visible en el panel.'));
        } else {
            acciones.push(botonAccionAdmin('archivar', 'Archivar', `data-admin-archivar="${c.id}" data-archivar="1"`, 'comcons-btn-secundario', 'Archivar concurso', 'Guarda el concurso en la sección Archivados sin eliminar inscripciones, pagos, aportes ni comprobantes.'));
        }
    }
    if (!c.inscripciones_total) {
        acciones.push(botonAccionAdmin('eliminar', 'Eliminar', `data-admin-eliminar="${c.id}"`, 'comcons-btn-peligro', 'Eliminar concurso', 'Elimina definitivamente el concurso. Solo está disponible cuando aún no tiene inscripciones, pagos ni aportes.'));
    }
    return acciones;
}

function htmlMiniaturaAdminConcurso(c) {
    if (c.portada_url) {
        return `<span class="comcons-admin-slide-mini" aria-hidden="true"><img src="${escapeHtml(imgUrl(c.portada_url, 180))}" alt="" loading="lazy" decoding="async"></span>`;
    }
    return `<span class="comcons-admin-slide-mini sin-portada" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8"></path><path d="M12 17v4"></path><path d="M7 4h10v5a5 5 0 0 1-10 0z"></path><path d="M7 5H4v2a3 3 0 0 0 3 3"></path><path d="M17 5h3v2a3 3 0 0 1-3 3"></path></svg></span>`;
}

function construirDetalleAdminConcurso(c, cargando) {
    if (!c) return '';
    const min = Number(c.min_participantes || 0);
    const panelId = `comcons-admin-panel-${c.id}`;
    return `
        <div class="comcons-admin-acordeon-panel" id="${panelId}" role="region" aria-label="Gestión de ${escapeHtml(c.titulo || 'Concurso')}">
            <div class="comcons-admin-datos">
                <div class="comcons-admin-fechas">
                    <div class="comcons-admin-fecha">
                        <span class="comcons-admin-dato-etiqueta">Apertura</span>
                        <strong class="comcons-admin-dato-valor">${escapeHtml(formatearFechaCorta(c.fecha_apertura))}</strong>
                        ${formatearHoraCorta(c.fecha_apertura) ? `<span class="comcons-admin-fecha-hora">${escapeHtml(formatearHoraCorta(c.fecha_apertura))}</span>` : ''}
                    </div>
                    <div class="comcons-admin-fecha">
                        <span class="comcons-admin-dato-etiqueta">Cierre</span>
                        <strong class="comcons-admin-dato-valor">${escapeHtml(formatearFechaCorta(c.fecha_cierre))}</strong>
                        ${formatearHoraCorta(c.fecha_cierre) ? `<span class="comcons-admin-fecha-hora">${escapeHtml(formatearHoraCorta(c.fecha_cierre))}</span>` : ''}
                    </div>
                    <div class="comcons-admin-fecha">
                        <span class="comcons-admin-dato-etiqueta">Finalistas</span>
                        <strong class="comcons-admin-dato-valor">${escapeHtml(formatearFechaCorta(c.fecha_finalistas))}</strong>
                        ${formatearHoraCorta(c.fecha_finalistas) ? `<span class="comcons-admin-fecha-hora">${escapeHtml(formatearHoraCorta(c.fecha_finalistas))}</span>` : ''}
                    </div>
                    <div class="comcons-admin-fecha">
                        <span class="comcons-admin-dato-etiqueta">Inicio votación</span>
                        <strong class="comcons-admin-dato-valor">${escapeHtml(formatearFechaCorta(c.fecha_votacion_inicio))}</strong>
                        ${formatearHoraCorta(c.fecha_votacion_inicio) ? `<span class="comcons-admin-fecha-hora">${escapeHtml(formatearHoraCorta(c.fecha_votacion_inicio))}</span>` : ''}
                    </div>
                    <div class="comcons-admin-fecha">
                        <span class="comcons-admin-dato-etiqueta">Cierre votación</span>
                        <strong class="comcons-admin-dato-valor">${escapeHtml(formatearFechaCorta(c.fecha_votacion_fin))}</strong>
                        ${formatearHoraCorta(c.fecha_votacion_fin) ? `<span class="comcons-admin-fecha-hora">${escapeHtml(formatearHoraCorta(c.fecha_votacion_fin))}</span>` : ''}
                    </div>
                    <div class="comcons-admin-fecha">
                        <span class="comcons-admin-dato-etiqueta">Resultados</span>
                        <strong class="comcons-admin-dato-valor">${escapeHtml(formatearFechaCorta(c.fecha_resultados))}</strong>
                        ${formatearHoraCorta(c.fecha_resultados) ? `<span class="comcons-admin-fecha-hora">${escapeHtml(formatearHoraCorta(c.fecha_resultados))}</span>` : ''}
                    </div>
                </div>
                <div class="comcons-admin-dato">
                    <span class="comcons-admin-dato-etiqueta">Pozo de premios</span>
                    <strong class="comcons-admin-dato-valor">${escapeHtml(formatearUSD(c.pozo_centavos))}</strong>
                </div>
                <div class="comcons-admin-dato">
                    <span class="comcons-admin-dato-etiqueta">Participantes</span>
                    <strong class="comcons-admin-dato-valor">${Number(c.inscripciones_total || 0)} inscritos · ${Number(c.inscripciones_count || 0)} obras</strong>
                </div>
                <div class="comcons-admin-dato">
                    <span class="comcons-admin-dato-etiqueta">Preinscripción</span>
                    <strong class="comcons-admin-dato-valor">${c.permite_preinscripcion ? 'Sí' : 'No'}${min > 0 ? ` · ${Number(c.preinscritos_count || 0)} / ${min}` : ''}${min > 0 && !c.minimo_alcanzado ? ` <span class="comcons-admin-dato-aviso">(faltan ${Number(c.faltan_participantes || 0)})</span>` : ''}</strong>
                </div>
                <div class="comcons-admin-dato">
                    <span class="comcons-admin-dato-etiqueta">Pagos pendientes</span>
                    <strong class="comcons-admin-dato-valor">${Number(c.pagos_pendientes || 0)}${Number(c.reembolsos_pendientes || 0) > 0 ? ` · ${Number(c.reembolsos_pendientes)} reembolso${Number(c.reembolsos_pendientes) === 1 ? '' : 's'}` : ''}</strong>
                </div>
            </div>
            <div class="comcons-admin-donaciones" data-admin-donaciones="${c.id}">${cargando ? '<div class="comcons-cargando">Cargando aportes al pozo…</div>' : ''}</div>
            <div class="comcons-admin-inscripciones" data-admin-inscripciones="${c.id}">${cargando ? '<div class="comcons-cargando">Cargando inscripciones…</div>' : ''}</div>
        </div>`;
}

function enlazarAccionesDetalleAdmin(cont) {
    const detalle = cont && cont.querySelector('#comcons-admin-acciones-flotantes');
    if (!detalle) return;
    detalle.querySelectorAll('[data-admin-editar]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const id = Number(btn.getAttribute('data-admin-editar'));
            const c = (adminConcursosCache || []).find((x) => Number(x.id) === id);
            pintarFormularioConcurso(cont, c || null);
        });
    });
    detalle.querySelectorAll('[data-admin-estado]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const id = Number(btn.getAttribute('data-admin-estado'));
            const estado = btn.getAttribute('data-estado');
            const estadoLabel = estado === 'publicado' ? 'publicar' : (estado === 'cerrado' ? 'cerrar inscripciones' : 'finalizar');
            if (!window.confirm(`¿Seguro que quieres ${estadoLabel} este concurso?`)) return;
            btn.disabled = true;
            try {
                await apiRequest(`/api/admin/comcons/${id}`, { method: 'PUT', body: JSON.stringify({ estado }) });
                adminAviso = { texto: 'Estado del concurso actualizado.', tipo: 'exito' };
                await cargarAdminConcursos();
            } catch (e) {
                adminAviso = { texto: mensajeError(e, 'No se pudo actualizar el estado.'), tipo: 'error' };
                await cargarAdminConcursos();
            }
        });
    });
    detalle.querySelectorAll('[data-admin-archivar]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const id = Number(btn.getAttribute('data-admin-archivar'));
            const archivar = btn.getAttribute('data-archivar') !== '0';
            const aviso = archivar
                ? '¿Archivar este concurso? Se moverá a la sección Archivados y conservará todo su historial.'
                : '¿Restaurar este concurso? Volverá a aparecer en su sección de historial.';
            if (!window.confirm(aviso)) return;
            btn.disabled = true;
            try {
                const res = await apiRequest(`/api/admin/comcons/${id}/archivar`, {
                    method: 'PUT',
                    body: JSON.stringify({ archivado: archivar })
                });
                adminConcursoAbierto = null;
                adminAviso = { texto: (res && res.message) || (archivar ? 'Concurso archivado.' : 'Concurso restaurado.'), tipo: 'exito' };
                await cargarAdminConcursos();
            } catch (e) {
                adminAviso = { texto: mensajeError(e, 'No se pudo archivar el concurso.'), tipo: 'error' };
                await cargarAdminConcursos();
            }
        });
    });
    detalle.querySelectorAll('[data-admin-eliminar]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const id = Number(btn.getAttribute('data-admin-eliminar'));
            if (!window.confirm('¿Eliminar este concurso? Esta acción no se puede deshacer.')) return;
            btn.disabled = true;
            try {
                await apiRequest(`/api/admin/comcons/${id}`, { method: 'DELETE' });
                adminConcursoAbierto = null;
                adminAviso = { texto: 'Concurso eliminado.', tipo: 'exito' };
                await cargarAdminConcursos();
            } catch (e) {
                adminAviso = { texto: mensajeError(e, 'No se pudo eliminar el concurso.'), tipo: 'error' };
                await cargarAdminConcursos();
            }
        });
    });
    detalle.querySelectorAll('[data-admin-cancelar]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const id = Number(btn.getAttribute('data-admin-cancelar'));
            const c = (adminConcursosCache || []).find((x) => Number(x.id) === id);
            const pagos = Number(c ? (c.preinscritos_count || 0) : 0);
            const aviso = pagos > 0
                ? `¿Cancelar este concurso? Se marcarán ${pagos} pago(s) verificados para reembolso del 100 % y el pozo se revertirá.`
                : '¿Cancelar este concurso? Esta acción no se puede deshacer.';
            if (!window.confirm(aviso)) return;
            btn.disabled = true;
            try {
                const res = await apiRequest(`/api/admin/comcons/${id}/cancelar`, { method: 'POST', body: JSON.stringify({}) });
                adminAviso = { texto: (res && res.message) || 'Concurso cancelado.', tipo: 'exito' };
                await cargarAdminConcursos();
            } catch (e) {
                adminAviso = { texto: mensajeError(e, 'No se pudo cancelar el concurso.'), tipo: 'error' };
                await cargarAdminConcursos();
            }
        });
    });
}

const ADMIN_FILTROS_CONCURSOS = [
    { id: 'en_curso', titulo: 'En curso' },
    { id: 'finalizados', titulo: 'Finalizados' },
    { id: 'cancelados', titulo: 'Cancelados' },
    { id: 'archivados', titulo: 'Archivados' }
];

function categoriaAdminConcurso(c) {
    if (!c) return 'en_curso';
    if (Number(c.archivado)) return 'archivados';
    if (c.estado === 'finalizado') return 'finalizados';
    if (c.estado === 'cancelado') return 'cancelados';
    return 'en_curso';
}

function htmlFiltrosConcursosAdmin(counts) {
    return `<div class="comcons-admin-filtros" role="tablist" aria-label="Clasificación de concursos">
        ${ADMIN_FILTROS_CONCURSOS.map((f) => `<button type="button" role="tab" class="comcons-admin-filtro${adminFiltroConcursos === f.id ? ' activo' : ''}" data-admin-filtro-concurso="${f.id}" aria-selected="${adminFiltroConcursos === f.id ? 'true' : 'false'}">
            <span>${f.titulo}</span>
            <span class="comcons-admin-filtro-count">${Number(counts[f.id] || 0)}</span>
        </button>`).join('')}
    </div>`;
}

function pintarAdminConcursos(cont) {
    document.body.classList.remove('comcons-admin-en-formulario');
    document.body.classList.add('comcons-admin-concursos');
    const lista = adminConcursosCache || [];
    if (!ADMIN_FILTROS_CONCURSOS.some((f) => f.id === adminFiltroConcursos)) adminFiltroConcursos = 'en_curso';
    const conteos = { en_curso: 0, finalizados: 0, cancelados: 0, archivados: 0 };
    lista.forEach((c) => { conteos[categoriaAdminConcurso(c)] = (conteos[categoriaAdminConcurso(c)] || 0) + 1; });

    let html = adminAviso ? `<div class="comcons-aviso ${adminAviso.tipo || 'exito'}">${escapeHtml(adminAviso.texto)}</div>` : '';
    adminAviso = null;
    const fabDockHtml = `<div class="comcons-admin-dock-item comcons-admin-dock-item-crear">
        <button type="button" class="comcons-admin-fab comcons-admin-dock-btn" id="comcons-admin-nuevo" aria-label="Crear concurso" title="Crear concurso" data-ayuda-titulo="Crear concurso" data-ayuda="Abre el asistente paso a paso para crear un nuevo concurso.">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"></path><path d="M5 12h14"></path></svg>
        </button>
    </div>`;

    html += '<div id="comcons-admin-form-wrap"></div>';
    html += '<div id="comcons-admin-lista-wrap">';
    html += htmlFiltrosConcursosAdmin(conteos);

    const enlazarFiltros = () => {
        cont.querySelectorAll('[data-admin-filtro-concurso]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const filtro = btn.getAttribute('data-admin-filtro-concurso');
                if (!filtro || filtro === adminFiltroConcursos) return;
                adminFiltroConcursos = filtro;
                adminConcursoAbierto = null;
                pintarAdminConcursos(cont);
            });
        });
    };
    const enlazarNuevo = () => {
        const btnNuevo = cont.querySelector('#comcons-admin-nuevo');
        if (btnNuevo) btnNuevo.addEventListener('click', () => pintarFormularioConcurso(cont, null));
    };

    if (adminFiltroConcursos === 'en_curso') {
        const activos = lista.filter((c) => categoriaAdminConcurso(c) === 'en_curso');
        if (!activos.length) {
            adminConcursoAbierto = null;
            html += '<div class="comcons-vacio">No hay concursos en curso. Crea uno nuevo con el botón +.</div>';
            html += `<div class="comcons-admin-dock" id="comcons-admin-dock"><div class="comcons-admin-acciones-flotantes" id="comcons-admin-acciones-flotantes"></div>${fabDockHtml}</div>`;
            html += '</div>';
            cont.innerHTML = html;
            enlazarFiltros();
            enlazarNuevo();
            return;
        }
        let activeIndex = activos.findIndex((c) => Number(c.id) === Number(adminConcursoAbierto));
        if (activeIndex < 0) activeIndex = 0;
        adminConcursoAbierto = activos[activeIndex].id;
        const slides = activos.map((c, idx) => `
            <article class="comcons-admin-slide${idx === activeIndex ? ' activo' : ''}" data-admin-slide="${c.id}" data-slide-index="${idx}">
                <button type="button" class="comcons-admin-slide-btn" data-admin-slide-btn="${idx}" aria-label="Ver concurso ${escapeHtml(c.titulo || 'Concurso')}" aria-current="${idx === activeIndex ? 'true' : 'false'}">
                    ${htmlMiniaturaAdminConcurso(c)}
                    <span class="comcons-admin-slide-textos">
                        <span class="comcons-admin-acordeon-titulo">${escapeHtml(c.titulo || 'Concurso')}</span>
                        <span class="comcons-admin-slide-chips">
                            <span class="comcons-chip fase-${escapeHtml(c.fase || '')}">${escapeHtml(faseEtiqueta(c.fase))}</span>
                            <span class="comcons-chip tipo">${c.tipo === 'fisico' ? 'Físico' : 'Digital'}</span>
                            ${c.visible ? '' : '<span class="comcons-chip fase-borrador">Oculto</span>'}
                        </span>
                    </span>
                    <span class="comcons-admin-slide-num" aria-hidden="true">${String(idx + 1).padStart(2, '0')}/${String(activos.length).padStart(2, '0')}</span>
                </button>
            </article>`).join('');
        const puntos = activos.map((c, idx) => `<button type="button" class="comcons-admin-carrusel-punto${idx === activeIndex ? ' activo' : ''}" data-admin-carrusel-ir="${idx}" aria-label="Ir al concurso ${idx + 1}: ${escapeHtml(c.titulo || '')}" aria-current="${idx === activeIndex ? 'true' : 'false'}"></button>`).join('');
        html += `
            <div class="comcons-admin-carrusel-wrap">
                <div class="comcons-admin-carrusel" id="comcons-admin-carrusel" tabindex="0" aria-label="Concursos en curso. Desliza para cambiar de concurso.">
                    <div class="comcons-admin-carrusel-track">${slides}</div>
                </div>
                <div class="comcons-admin-carrusel-controles">
                    <div class="comcons-admin-carrusel-puntos" role="group" aria-label="Seleccionar concurso">${puntos}</div>
                    <span class="comcons-admin-carrusel-contador" id="comcons-admin-carrusel-contador">${activeIndex + 1} de ${activos.length}</span>
                </div>
            </div>
            <div class="comcons-admin-detalle-activo" id="comcons-admin-detalle-activo">
                ${construirDetalleAdminConcurso(activos[activeIndex], true)}
            </div>
            <div class="comcons-admin-dock" id="comcons-admin-dock">
                <div class="comcons-admin-acciones-flotantes" id="comcons-admin-acciones-flotantes">
                    ${accionesAdminConcurso(activos[activeIndex]).join('')}
                </div>
                ${fabDockHtml}
            </div>`;
        html += '</div>';
        cont.innerHTML = html;
        enlazarFiltros();
        enlazarNuevo();

        const carrusel = cont.querySelector('#comcons-admin-carrusel');
        const detalleActivo = cont.querySelector('#comcons-admin-detalle-activo');
        const accionesFlotantes = cont.querySelector('#comcons-admin-acciones-flotantes');
        let currentIndex = activeIndex;
        let scrollTimer = null;

        const actualizarControles = (idx) => {
            cont.querySelectorAll('[data-admin-slide]').forEach((slide) => {
                const activo = Number(slide.getAttribute('data-slide-index')) === idx;
                slide.classList.toggle('activo', activo);
                const b = slide.querySelector('[data-admin-slide-btn]');
                if (b) b.setAttribute('aria-current', activo ? 'true' : 'false');
            });
            cont.querySelectorAll('[data-admin-carrusel-ir]').forEach((p) => {
                const activo = Number(p.getAttribute('data-admin-carrusel-ir')) === idx;
                p.classList.toggle('activo', activo);
                p.setAttribute('aria-current', activo ? 'true' : 'false');
            });
            const contador = cont.querySelector('#comcons-admin-carrusel-contador');
            if (contador) contador.textContent = (idx + 1) + ' de ' + activos.length;
        };

        const cargarDetalleActivo = (idx) => {
            const concurso = activos[idx];
            if (!concurso || !detalleActivo) return;
            currentIndex = idx;
            adminConcursoAbierto = concurso.id;
            actualizarControles(idx);
            detalleActivo.innerHTML = construirDetalleAdminConcurso(concurso, true);
            if (accionesFlotantes) accionesFlotantes.innerHTML = accionesAdminConcurso(concurso).join('');
            enlazarAccionesDetalleAdmin(cont);
            cargarDonacionesAcordeon(concurso.id, cont);
            cargarInscripcionesAcordeon(concurso.id, cont);
        };

        const irASlide = (idx, suave) => {
            const destino = Math.max(0, Math.min(activos.length - 1, idx));
            if (!carrusel) return;
            const left = destino * carrusel.clientWidth;
            if (suave && typeof carrusel.scrollTo === 'function') carrusel.scrollTo({ left, behavior: 'smooth' });
            else carrusel.scrollLeft = left;
            if (destino !== currentIndex) cargarDetalleActivo(destino);
            else actualizarControles(destino);
        };

        if (carrusel) {
            carrusel.scrollLeft = activeIndex * carrusel.clientWidth;
            carrusel.addEventListener('scroll', () => {
                if (scrollTimer) clearTimeout(scrollTimer);
                scrollTimer = setTimeout(() => {
                    scrollTimer = null;
                    const ancho = carrusel.clientWidth || 1;
                    const idx = Math.max(0, Math.min(activos.length - 1, Math.round(carrusel.scrollLeft / ancho)));
                    if (idx !== currentIndex) cargarDetalleActivo(idx);
                    else actualizarControles(idx);
                }, 90);
            }, { passive: true });
        }
        actualizarControles(activeIndex);
        enlazarAccionesDetalleAdmin(cont);
        cargarDonacionesAcordeon(activos[activeIndex].id, cont);
        cargarInscripcionesAcordeon(activos[activeIndex].id, cont);

        cont.querySelectorAll('[data-admin-slide-btn]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const idx = Number(btn.getAttribute('data-admin-slide-btn'));
                if (Number.isFinite(idx)) irASlide(idx, true);
            });
        });
        cont.querySelectorAll('[data-admin-carrusel-ir]').forEach((p) => {
            p.addEventListener('click', () => {
                const idx = Number(p.getAttribute('data-admin-carrusel-ir'));
                if (Number.isFinite(idx)) irASlide(idx, true);
            });
        });
        if (window.ResizeObserver && carrusel) {
            const ro = new ResizeObserver(() => {
                if (!carrusel.isConnected) { ro.disconnect(); return; }
                carrusel.scrollLeft = currentIndex * carrusel.clientWidth;
            });
            ro.observe(carrusel);
        }
        return;
    }

    // ==========================================
    // HISTORIAL: Finalizados / Cancelados / Archivados
    // ==========================================
    const filtroActual = ADMIN_FILTROS_CONCURSOS.find((f) => f.id === adminFiltroConcursos) || ADMIN_FILTROS_CONCURSOS[0];
    const historial = lista.filter((c) => categoriaAdminConcurso(c) === adminFiltroConcursos);
    const seleccionado = historial.find((c) => Number(c.id) === Number(adminConcursoAbierto)) || null;
    if (!seleccionado) adminConcursoAbierto = null;

    if (seleccionado) {
        const idxSel = historial.findIndex((c) => Number(c.id) === Number(seleccionado.id));
        html += `<div class="comcons-admin-historial-cabecera">
            <button type="button" class="comcons-admin-historial-volver" data-admin-hist-volver>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"></path><path d="m12 19-7-7 7-7"></path></svg>
                <span>Volver a ${escapeHtml(filtroActual.titulo)}</span>
            </button>
            <span class="comcons-admin-historial-contador">${idxSel + 1} de ${historial.length}</span>
        </div>`;
        html += `<div class="comcons-admin-detalle-activo" id="comcons-admin-detalle-activo">${construirDetalleAdminConcurso(seleccionado, true)}</div>`;
        html += `<div class="comcons-admin-dock" id="comcons-admin-dock">
            <div class="comcons-admin-acciones-flotantes" id="comcons-admin-acciones-flotantes">${accionesAdminConcurso(seleccionado).join('')}</div>
            ${fabDockHtml}
        </div>`;
        html += '</div>';
        cont.innerHTML = html;
        enlazarFiltros();
        enlazarNuevo();
        enlazarAccionesDetalleAdmin(cont);
        cargarDonacionesAcordeon(seleccionado.id, cont);
        cargarInscripcionesAcordeon(seleccionado.id, cont);
        const btnVolver = cont.querySelector('[data-admin-hist-volver]');
        if (btnVolver) {
            btnVolver.addEventListener('click', () => {
                adminConcursoAbierto = null;
                pintarAdminConcursos(cont);
            });
        }
        return;
    }

    if (!historial.length) {
        html += `<div class="comcons-vacio">No hay concursos en ${escapeHtml(filtroActual.titulo.toLowerCase())}.</div>`;
    } else {
        const filas = historial.map((c) => {
            const estadoTexto = c.estado === 'cancelado' ? 'Cancelado' : 'Finalizado';
            const pend = Number(c.reembolsos_pendientes || 0) + Number(c.reembolsos_donaciones_pendientes || 0);
            const fecha = c.fecha_resultados ? 'Resultados ' + formatearFechaCorta(c.fecha_resultados) : '';
            const sub = [
                estadoTexto,
                Number(c.inscripciones_total || 0) + ' inscritos',
                fecha,
                pend > 0 ? pend + ' reembolso' + (pend === 1 ? '' : 's') + ' pendiente' + (pend === 1 ? '' : 's') : ''
            ].filter(Boolean).join(' · ');
            return `<button type="button" class="comcons-admin-hist-item" data-admin-hist-item="${c.id}">
                ${htmlMiniaturaAdminConcurso(c)}
                <span class="comcons-admin-hist-textos">
                    <strong>${escapeHtml(c.titulo || 'Concurso')}</strong>
                    <span>${escapeHtml(sub)}</span>
                </span>
                <span class="comcons-admin-hist-flecha" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
                </span>
            </button>`;
        }).join('');
        html += `<div class="comcons-admin-historial-lista" id="comcons-admin-historial-lista">${filas}</div>`;
    }
    html += `<div class="comcons-admin-dock" id="comcons-admin-dock"><div class="comcons-admin-acciones-flotantes" id="comcons-admin-acciones-flotantes"></div>${fabDockHtml}</div>`;
    html += '</div>';
    cont.innerHTML = html;
    enlazarFiltros();
    enlazarNuevo();

    cont.querySelectorAll('[data-admin-hist-item]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const id = Number(btn.getAttribute('data-admin-hist-item'));
            if (!Number.isFinite(id)) return;
            adminConcursoAbierto = id;
            pintarAdminConcursos(cont);
        });
    });
}

let fechaPickerAdmin = null;

function htmlCampoFechaAdmin(campo, etiqueta, valor) {
    const val = aInputLocal(valor);
    const fecha = val ? formatearFechaCorta(val) : 'Seleccionar';
    const hora = val ? formatearHoraCorta(val) : '';
    return `<div class="comcons-campo comcons-campo-fecha">
        <span>${escapeHtml(etiqueta)}</span>
        <input type="hidden" name="${campo}" value="${escapeHtml(val)}">
        <button type="button" class="comcons-admin-fecha-btn${val ? ' con-fecha' : ''}" data-admin-fecha="${campo}" data-etiqueta="${escapeHtml(etiqueta)}" aria-label="${escapeHtml(etiqueta)}: ${escapeHtml(val ? formatearFechaHora(val) : 'sin fecha')}">
            <span class="comcons-admin-fecha-btn-textos">
                <strong data-fecha-fecha>${escapeHtml(fecha)}</strong>
                <span data-fecha-hora>${escapeHtml(hora)}</span>
            </span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="16" rx="2.5"></rect><path d="M8 2.5v4M16 2.5v4M3 9.5h18"></path></svg>
        </button>
    </div>`;
}

function actualizarBotonFechaAdmin(btn, valor) {
    if (!btn) return;
    const fechaEl = btn.querySelector('[data-fecha-fecha]');
    const horaEl = btn.querySelector('[data-fecha-hora]');
    const etiqueta = btn.getAttribute('data-etiqueta') || 'Fecha';
    if (valor) {
        if (fechaEl) fechaEl.textContent = formatearFechaCorta(valor);
        if (horaEl) horaEl.textContent = formatearHoraCorta(valor);
        btn.classList.add('con-fecha');
        btn.setAttribute('aria-label', etiqueta + ': ' + formatearFechaHora(valor));
    } else {
        if (fechaEl) fechaEl.textContent = 'Seleccionar';
        if (horaEl) horaEl.textContent = '';
        btn.classList.remove('con-fecha');
        btn.setAttribute('aria-label', etiqueta + ': sin fecha');
    }
}

function cerrarFechaPickerAdmin() {
    if (!fechaPickerAdmin) return;
    if (fechaPickerAdmin.keyHandler) {
        document.removeEventListener('keydown', fechaPickerAdmin.keyHandler);
    }
    if (fechaPickerAdmin.overlay && fechaPickerAdmin.overlay.parentElement) {
        fechaPickerAdmin.overlay.remove();
    }
    document.body.classList.remove('comcons-fecha-modal-abierto');
    fechaPickerAdmin = null;
}

function dibujarCalendarioAdmin() {
    const st = fechaPickerAdmin;
    if (!st) return;
    const cont = st.overlay.querySelector('#comcons-admin-fecha-cal');
    if (!cont) return;
    const [anoBase, mesBaseNum] = st.mesBase.split('-').map(Number);
    const offset = (new Date(anoBase, mesBaseNum - 1, 1).getDay() + 6) % 7;
    const totalDias = new Date(anoBase, mesBaseNum, 0).getDate();
    const hoy = new Date();
    const hoyIso = hoy.getFullYear() + '-' + String(hoy.getMonth() + 1).padStart(2, '0') + '-' + String(hoy.getDate()).padStart(2, '0');
    const selIso = st.anio + '-' + String(st.mes).padStart(2, '0') + '-' + String(st.dia).padStart(2, '0');
    let celdas = '';
    for (let i = 0; i < offset; i++) celdas += '<span class="comcons-cal-dia-vacio" aria-hidden="true"></span>';
    for (let d = 1; d <= totalDias; d++) {
        const iso = st.mesBase + '-' + String(d).padStart(2, '0');
        const seleccionado = iso === selIso;
        const esHoy = iso === hoyIso;
        celdas += `<button type="button" class="comcons-cal-dia${seleccionado ? ' seleccionado' : ''}${esHoy ? ' hoy' : ''}" data-fecha-dia="${iso}" aria-label="${d} de ${MESES_COMPLETOS[mesBaseNum - 1]} de ${anoBase}"${seleccionado ? ' aria-current="date"' : ''}>${d}</button>`;
    }
    cont.innerHTML = `
        <div class="comcons-cal-top">
            <button type="button" class="comcons-cal-nav" data-fecha-mes="-1" aria-label="Mes anterior">‹</button>
            <strong class="comcons-cal-titulo">${MESES_PAGO[mesBaseNum - 1]} ${anoBase}</strong>
            <button type="button" class="comcons-cal-nav" data-fecha-mes="1" aria-label="Mes siguiente">›</button>
        </div>
        <div class="comcons-cal-semana" aria-hidden="true"><span>L</span><span>M</span><span>M</span><span>J</span><span>V</span><span>S</span><span>D</span></div>
        <div class="comcons-cal-dias">${celdas}</div>
        <div class="comcons-cal-pie">
            <button type="button" class="comcons-cal-hoy" data-fecha-hoy>Hoy</button>
            <span class="comcons-admin-fecha-cal-seleccion">${escapeHtml(formatearFechaCorta(selIso))}</span>
        </div>`;
}

function abrirFechaPickerAdmin(campo, etiqueta, btn) {
    const form = btn && btn.closest('form');
    const input = form ? form.querySelector(`[name="${campo}"]`) : null;
    let inicial = input && input.value ? new Date(input.value) : new Date();
    if (isNaN(inicial.getTime())) inicial = new Date();
    if (!input || !input.value) {
        // Hora por defecto: 09:00 si el campo está vacío
        inicial = new Date(inicial.getFullYear(), inicial.getMonth(), inicial.getDate(), 9, 0);
    }
    const pad = (n) => String(n).padStart(2, '0');
    const st = {
        campo,
        etiqueta,
        btn,
        input,
        anio: inicial.getFullYear(),
        mes: inicial.getMonth() + 1,
        dia: inicial.getDate(),
        hora: inicial.getHours(),
        minuto: inicial.getMinutes(),
        mesBase: inicial.getFullYear() + '-' + pad(inicial.getMonth() + 1),
        overlay: null,
        keyHandler: null
    };
    cerrarFechaPickerAdmin();
    fechaPickerAdmin = st;

    const overlay = document.createElement('div');
    overlay.className = 'comcons-admin-fecha-overlay';
    overlay.innerHTML = `
        <div class="comcons-admin-fecha-modal comcons-form" role="dialog" aria-modal="true" aria-labelledby="comcons-fecha-modal-titulo">
            <div class="comcons-admin-fecha-modal-head">
                <div class="comcons-admin-fecha-modal-head-textos">
                    <span class="comcons-admin-fecha-modal-eyebrow">Elegir fecha y hora</span>
                    <h4 id="comcons-fecha-modal-titulo">${escapeHtml(etiqueta)}</h4>
                </div>
                <button type="button" class="comcons-admin-fecha-cerrar" data-fecha-cerrar aria-label="Cerrar">✕</button>
            </div>
            <div class="comcons-admin-fecha-cal comcons-pago-calendario" id="comcons-admin-fecha-cal"></div>
            <div class="comcons-admin-fecha-tiempo">
                <div class="comcons-campo"><span>Hora</span>
                    <select id="comcons-fecha-hora" aria-label="Hora">
                        ${Array.from({ length: 24 }, (_, h) => `<option value="${pad(h)}"${h === st.hora ? ' selected' : ''}>${pad(h)}</option>`).join('')}
                    </select>
                </div>
                <div class="comcons-campo"><span>Minuto</span>
                    <select id="comcons-fecha-minuto" aria-label="Minuto">
                        ${Array.from({ length: 60 }, (_, m) => `<option value="${pad(m)}"${m === st.minuto ? ' selected' : ''}>${pad(m)}</option>`).join('')}
                    </select>
                </div>
            </div>
            <div class="comcons-admin-fecha-footer">
                <button type="button" class="comcons-btn comcons-btn-secundario" data-fecha-cancelar>Cancelar</button>
                <button type="button" class="comcons-btn comcons-btn-primario" data-fecha-aplicar>Aplicar</button>
            </div>
        </div>`;
    document.body.appendChild(overlay);
    document.body.classList.add('comcons-fecha-modal-abierto');
    st.overlay = overlay;
    dibujarCalendarioAdmin();

    const selHora = overlay.querySelector('#comcons-fecha-hora');
    const selMinuto = overlay.querySelector('#comcons-fecha-minuto');
    initCustomSelect(selHora, 'Hora');
    initCustomSelect(selMinuto, 'Minuto');
    if (selHora) selHora.addEventListener('change', () => { st.hora = Number(selHora.value) || 0; });
    if (selMinuto) selMinuto.addEventListener('change', () => { st.minuto = Number(selMinuto.value) || 0; });

    overlay.addEventListener('click', (ev) => {
        if (ev.target === overlay) { cerrarFechaPickerAdmin(); return; }
        const t = ev.target instanceof Element ? ev.target : null;
        if (!t) return;
        if (t.closest('[data-fecha-cerrar]') || t.closest('[data-fecha-cancelar]')) {
            cerrarFechaPickerAdmin();
            return;
        }
        if (t.closest('[data-fecha-aplicar]')) {
            const hora = pad(Number(selHora ? selHora.value : st.hora) || 0);
            const minuto = pad(Number(selMinuto ? selMinuto.value : st.minuto) || 0);
            const iso = st.anio + '-' + pad(st.mes) + '-' + pad(st.dia) + 'T' + hora + ':' + minuto;
            if (st.input) st.input.value = iso;
            actualizarBotonFechaAdmin(st.btn, iso);
            cerrarFechaPickerAdmin();
            return;
        }
        const nav = t.closest('[data-fecha-mes]');
        if (nav) {
            const delta = Number(nav.getAttribute('data-fecha-mes')) || 0;
            const [y, m] = st.mesBase.split('-').map(Number);
            const d = new Date(y, m - 1 + delta, 1);
            st.mesBase = d.getFullYear() + '-' + pad(d.getMonth() + 1);
            dibujarCalendarioAdmin();
            return;
        }
        const dia = t.closest('[data-fecha-dia]');
        if (dia) {
            const isoDia = dia.getAttribute('data-fecha-dia');
            const partes = isoDia ? isoDia.split('-').map(Number) : [];
            if (partes.length === 3) {
                st.anio = partes[0];
                st.mes = partes[1];
                st.dia = partes[2];
                st.mesBase = partes[0] + '-' + pad(partes[1]);
                dibujarCalendarioAdmin();
            }
            return;
        }
        if (t.closest('[data-fecha-hoy]')) {
            const hoy = new Date();
            st.anio = hoy.getFullYear();
            st.mes = hoy.getMonth() + 1;
            st.dia = hoy.getDate();
            st.mesBase = st.anio + '-' + pad(st.mes);
            dibujarCalendarioAdmin();
        }
    });

    st.keyHandler = (ev) => {
        if (ev.key === 'Escape') {
            ev.preventDefault();
            cerrarFechaPickerAdmin();
        }
    };
    document.addEventListener('keydown', st.keyHandler);
}

let previewTarjetaOverlay = null;
let previewTarjetaKeyHandler = null;

function cerrarPreviewTarjetaConcurso() {
    if (previewTarjetaKeyHandler) {
        document.removeEventListener('keydown', previewTarjetaKeyHandler);
        previewTarjetaKeyHandler = null;
    }
    if (previewTarjetaOverlay && previewTarjetaOverlay.parentElement) {
        previewTarjetaOverlay.remove();
    }
    previewTarjetaOverlay = null;
    document.body.classList.remove('comcons-preview-modal-abierto');
}

function construirPreviewConcurso(form, original, portadaUrl) {
    const val = (name) => {
        const el = form.querySelector(`[name="${name}"]`);
        return el ? el.value : '';
    };
    const check = (name) => {
        const el = form.querySelector(`[name="${name}"]`);
        return !!(el && el.checked);
    };
    const titulo = val('titulo').trim() || 'Título del concurso';
    const precioCentavos = Math.max(0, Math.round((Number(val('precio')) || 0) * 100));
    const porcentaje = Math.min(100, Math.max(0, Number(val('porcentaje')) || 0));
    const permite = check('permite_preinscripcion');
    const min = Math.max(0, parseInt(val('min_participantes'), 10) || 0);
    const ap = val('fecha_apertura') || null;
    const ci = val('fecha_cierre') || null;
    const finF = val('fecha_finalistas') || null;
    const votIni = val('fecha_votacion_inicio') || null;
    const votFin = val('fecha_votacion_fin') || null;
    const fr = val('fecha_resultados') || null;
    const estado = val('estado') || 'borrador';
    const visible = check('visible');
    const ahora = new Date();
    const dAp = ap ? new Date(ap) : null;
    const dCi = ci ? new Date(ci) : null;
    const dVotIni = votIni ? new Date(votIni) : null;
    const dVotFin = votFin ? new Date(votFin) : null;
    const faseTrasCierre = () => {
        if (dVotIni && dVotFin) {
            if (ahora < dVotIni) return 'en_juicio';
            if (ahora <= dVotFin) return 'votacion';
            return 'en_deliberacion';
        }
        if (dVotIni) return ahora < dVotIni ? 'en_juicio' : 'votacion';
        if (dVotFin) return ahora <= dVotFin ? 'votacion' : 'en_deliberacion';
        return 'en_juicio';
    };
    let fase = 'proximo';
    if (estado === 'finalizado') fase = 'finalizado';
    else if (estado === 'cerrado') fase = faseTrasCierre();
    else if (estado === 'borrador') fase = 'borrador';
    else if (dCi && !isNaN(dCi.getTime()) && ahora > dCi) fase = faseTrasCierre();
    else if (dAp && !isNaN(dAp.getTime()) && ahora < dAp) fase = 'proximo';
    else fase = 'abierto';
    const inscripcion_abierta = visible && estado === 'publicado' && fase === 'abierto';
    const preinscripcion_abierta = visible && permite && estado !== 'finalizado' && estado !== 'cerrado' && !inscripcion_abierta;
    const preins = original ? Number(original.preinscritos_count || 0) : 0;
    const pozo = original ? Number(original.pozo_centavos || 0) : 0;
    return {
        id: 'preview',
        titulo,
        tipo: val('tipo') || 'digital',
        descripcion: val('descripcion'),
        lugar: val('lugar'),
        portada_url: portadaUrl || (original && original.portada_url) || '',
        fase,
        estado,
        visible,
        fecha_apertura: ap,
        fecha_cierre: ci,
        fecha_finalistas: finF,
        fecha_votacion_inicio: votIni,
        fecha_votacion_fin: votFin,
        fecha_resultados: fr,
        precio_inscripcion_centavos: precioCentavos,
        porcentaje_pozo: porcentaje,
        permite_preinscripcion: permite,
        min_participantes: min,
        preinscritos_count: preins,
        minimo_alcanzado: min > 0 && preins >= min,
        faltan_participantes: Math.max(0, min - preins),
        pozo_centavos: pozo,
        inscripcion_abierta,
        preinscripcion_abierta
    };
}

function abrirPreviewTarjetaConcurso(form, original, portadaLocalUrl) {
    cerrarPreviewTarjetaConcurso();
    const data = construirPreviewConcurso(form, original, portadaLocalUrl);
    const overlay = document.createElement('div');
    overlay.className = 'comcons-admin-card-preview-overlay';
    overlay.innerHTML = `
        <div class="comcons-admin-card-preview-panel" role="dialog" aria-modal="true" aria-labelledby="comcons-preview-titulo">
            <div class="comcons-admin-card-preview-head">
                <div>
                    <span class="comcons-admin-card-preview-eyebrow">Vista previa</span>
                    <h4 id="comcons-preview-titulo">Así se verá en Comcons</h4>
                </div>
                <button type="button" class="comcons-admin-card-preview-cerrar" data-preview-cerrar aria-label="Cerrar vista previa">✕</button>
            </div>
            <div class="comcons-admin-card-preview">${tarjetaConcursoHTML(data, 0, 1)}</div>
        </div>`;
    document.body.appendChild(overlay);
    document.body.classList.add('comcons-preview-modal-abierto');
    previewTarjetaOverlay = overlay;
    overlay.addEventListener('click', (ev) => {
        if (ev.target === overlay || (ev.target instanceof Element && ev.target.closest('[data-preview-cerrar]'))) {
            cerrarPreviewTarjetaConcurso();
        }
    });
    previewTarjetaKeyHandler = (ev) => {
        if (ev.key === 'Escape') {
            ev.preventDefault();
            cerrarPreviewTarjetaConcurso();
        }
    };
    document.addEventListener('keydown', previewTarjetaKeyHandler);
}

function formatearFechaBasesCliente(valor) {
    if (!valor) return 'Por definir';
    const d = new Date(valor);
    if (isNaN(d.getTime())) return 'Por definir';
    const fecha = formatearFecha(d);
    const hora = d.toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' });
    return fecha + ', ' + hora;
}

function renderBasesPlantillaCliente(plantilla, valores) {
    const vals = valores || {};
    let texto = String(plantilla || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, clave) =>
        Object.prototype.hasOwnProperty.call(vals, clave) ? String(vals[clave]) : match
    );
    texto = texto.replace(/\n{3,}/g, '\n\n').trim();
    let numero = 0;
    texto = texto.replace(/^(\d{1,2})\.\s+(.+)$/gm, (m, _n, titulo) => `${++numero}. ${titulo}`);
    return texto;
}

function valoresBasesDesdeFormulario(form, original) {
    const val = (name) => {
        const el = form.querySelector(`[name="${name}"]`);
        return el ? el.value : '';
    };
    const min = Math.max(0, parseInt(val('min_participantes'), 10) || 0);
    const precio = (Number(val('precio')) || 0).toFixed(2);
    const porcentaje = String(Number(val('porcentaje')) || 0);
    const premios = 'el 100 % del pozo acumulado por las inscripciones verificadas y los aportes al pozo';
    return {
        titulo: (original && original.titulo) || 'Título del concurso',
        precio,
        porcentaje_pozo: porcentaje,
        min_participantes: min > 0 ? String(min) : '0 (sin mínimo obligatorio)',
        max_participantes: 'ilimitado',
        fecha_apertura: formatearFechaBasesCliente(val('fecha_apertura')),
        fecha_cierre: formatearFechaBasesCliente(val('fecha_cierre')),
        fecha_finalistas: formatearFechaBasesCliente(val('fecha_finalistas')),
        fecha_votacion_inicio: formatearFechaBasesCliente(val('fecha_votacion_inicio')),
        fecha_votacion_fin: formatearFechaBasesCliente(val('fecha_votacion_fin')),
        fecha_resultados: formatearFechaBasesCliente(val('fecha_resultados')),
        reparto_premios: premios,
        seccion_agradecimientos: '10. Agradecimientos al pozo de premios\nLos agradecimientos aparecerán aquí cuando existan aportes verificados.'
    };
}

async function pintarPreviewBasesFormulario(form, original) {
    const cont = form.querySelector('#comcons-admin-bases-preview');
    if (!cont) return;
    cont.innerHTML = '<div class="comcons-cargando">Cargando bases universales…</div>';
    try {
        const res = await apiRequest('/comcons/bases', { cache: 'no-store' });
        if (!res || !res.success) throw new Error('No se pudieron cargar las bases.');
        const version = res.version || '1.0';
        const actualizado = res.actualizado_en ? formatearFechaBasesCliente(res.actualizado_en) : formatearFechaBasesCliente(new Date());
        const tituloForm = form.querySelector('[name="titulo"]') ? form.querySelector('[name="titulo"]').value.trim() : '';
        const valores = valoresBasesDesdeFormulario(form, original);
        if (tituloForm) valores.titulo = tituloForm;
        valores.version_bases = version;
        valores.fecha_actualizacion = actualizado;
        const texto = renderBasesPlantillaCliente(res.bases, valores);
        cont.innerHTML = `
            <div class="comcons-bases-preview-cabecera">
                <span class="comcons-bases-preview-eyebrow">Vista de las bases</span>
                <strong>Bases universales de Creatio</strong>
                <span class="comcons-bases-preview-chip">Versión ${escapeHtml(version)}</span>
            </div>
            <div class="comcons-bases-texto">${textoConSaltos(texto)}</div>`;
    } catch (e) {
        cont.innerHTML = `<div class="comcons-aviso error">${escapeHtml(mensajeError(e, 'No se pudieron cargar las bases universales.'))}</div>`;
    }
}

function cerrarFormularioAdmin() {
    const wrap = document.getElementById('comcons-admin-form-wrap');
    if (!wrap || !wrap.innerHTML.trim()) return false;
    const cont = document.getElementById('comcons-admin-contenido');
    wrap.innerHTML = '';
    const fab = cont && cont.querySelector('#comcons-admin-nuevo');
    if (fab) fab.classList.remove('hidden');
    const listaWrap = cont && cont.querySelector('#comcons-admin-lista-wrap');
    if (listaWrap) listaWrap.classList.remove('hidden');
    document.body.classList.remove('comcons-admin-en-formulario');
    return true;
}

let generadorDescripcionKeyHandler = null;

function cerrarGeneradorDescripcion() {
    const overlay = document.getElementById('comcons-gen-desc-overlay');
    if (overlay) overlay.remove();
    if (generadorDescripcionKeyHandler) {
        document.removeEventListener('keydown', generadorDescripcionKeyHandler);
        generadorDescripcionKeyHandler = null;
    }
}

function abrirGeneradorDescripcionConcurso(form) {
    if (!form) return;
    cerrarGeneradorDescripcion();
    const inputTitulo = form.querySelector('[name="titulo"]');
    const textarea = form.querySelector('[name="descripcion"]');
    const tituloActual = String((inputTitulo && inputTitulo.value) || '').trim();

    const overlay = document.createElement('div');
    overlay.id = 'comcons-gen-desc-overlay';
    overlay.className = 'comcons-gen-desc-overlay';
    overlay.innerHTML = `
        <div class="comcons-gen-desc-modal" role="dialog" aria-modal="true" aria-labelledby="comcons-gen-desc-titulo">
            <div class="comcons-gen-desc-cabecera">
                <div class="comcons-gen-desc-titulos">
                    <span class="comcons-gen-desc-etiqueta">Generación con IA · Táchira</span>
                    <h3 id="comcons-gen-desc-titulo">Generar descripción</h3>
                    <p class="comcons-gen-desc-sub">${tituloActual ? 'Para: <strong>' + escapeHtml(tituloActual) + '</strong>' : 'Escribe primero el título del concurso.'}</p>
                </div>
                <button type="button" class="comcons-gen-desc-cerrar" aria-label="Cerrar generador">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>
                </button>
            </div>
            <div class="comcons-gen-desc-cuerpo">
                <p class="comcons-gen-desc-ia-nota">La IA buscará información en internet sobre el nombre del concurso, siempre relacionada con el Táchira, y redactará dos propuestas con sus fuentes. Revísalas y edítalas antes de guardar.</p>
                <div class="comcons-gen-desc-estado" id="comcons-gen-desc-estado" role="status" aria-live="polite"></div>
                <div class="comcons-gen-desc-resultados" id="comcons-gen-desc-resultados"></div>
                <div class="comcons-gen-desc-acciones">
                    <button type="button" class="comcons-btn comcons-btn-primario comcons-gen-desc-generar" id="comcons-gen-desc-generar">Generar propuestas</button>
                </div>
            </div>
        </div>`;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', (ev) => { if (ev.target === overlay) cerrarGeneradorDescripcion(); });
    generadorDescripcionKeyHandler = (ev) => {
        if (ev.key === 'Escape') { ev.preventDefault(); cerrarGeneradorDescripcion(); }
    };
    document.addEventListener('keydown', generadorDescripcionKeyHandler);
    overlay.querySelector('.comcons-gen-desc-cerrar').addEventListener('click', cerrarGeneradorDescripcion);

    const estado = overlay.querySelector('#comcons-gen-desc-estado');
    const resultados = overlay.querySelector('#comcons-gen-desc-resultados');
    const btnGenerar = overlay.querySelector('#comcons-gen-desc-generar');
    let generando = false;

    const pintarResultados = (propuestas, fuentes) => {
        if (!propuestas || !propuestas.length) {
            resultados.innerHTML = '<div class="comcons-gen-desc-vacio">No se generaron propuestas. Intenta de nuevo.</div>';
            return;
        }
        const fuentesValidas = (Array.isArray(fuentes) ? fuentes : []).filter((f) => f && /^https?:\/\//i.test(String(f.url || '')));
        const fuentesHtml = fuentesValidas.length
            ? `<div class="comcons-gen-desc-fuentes"><span>Fuentes consultadas</span>${fuentesValidas.map((f) => `<a href="${escapeHtml(f.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(f.titulo || f.url)}</a>`).join('')}</div>`
            : '';
        resultados.innerHTML = propuestas.map((p, idx) => `
            <article class="comcons-gen-desc-propuesta">
                <div class="comcons-gen-desc-propuesta-cab">
                    <span>Propuesta ${idx + 1}</span>
                    <span>${escapeHtml(p.etiqueta_tema || '')}</span>
                </div>
                <p>${escapeHtml(p.descripcion || '')}</p>
                <button type="button" class="comcons-gen-desc-usar" data-gen-usar="${idx}">Usar esta descripción</button>
            </article>`).join('') + fuentesHtml;
        resultados.querySelectorAll('[data-gen-usar]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const idx = Number(btn.getAttribute('data-gen-usar'));
                const p = propuestas[idx];
                if (!p || !textarea) return;
                textarea.value = p.descripcion || '';
                textarea.dispatchEvent(new Event('input', { bubbles: true }));
                cerrarGeneradorDescripcion();
                showSuccess('Descripción insertada. Puedes editarla antes de guardar el concurso.');
                if (typeof textarea.focus === 'function') textarea.focus();
            });
        });
    };

    const generar = async () => {
        if (generando) return;
        const titulo = String((inputTitulo && inputTitulo.value) || '').trim();
        if (!titulo) {
            estado.textContent = 'Escribe primero el título del concurso para poder generar la descripción.';
            estado.className = 'comcons-gen-desc-estado error';
            return;
        }
        generando = true;
        btnGenerar.disabled = true;
        btnGenerar.textContent = 'Generando con IA…';
        estado.textContent = 'La IA está buscando información en internet sobre el Táchira y redactando las propuestas…';
        estado.className = 'comcons-gen-desc-estado';
        try {
            const res = await apiRequest('/api/admin/comcons/generar-descripcion-ia', {
                method: 'POST',
                body: JSON.stringify({ titulo })
            });
            if (!res || !res.success) throw new Error((res && res.error) || 'No se pudo generar la descripción con IA.');
            estado.textContent = '';
            pintarResultados(res.propuestas || [], res.fuentes || []);
        } catch (e) {
            estado.textContent = mensajeError(e, 'No se pudo generar la descripción con IA.');
            estado.className = 'comcons-gen-desc-estado error';
            showError(mensajeError(e, 'No se pudo generar la descripción con IA.'));
        } finally {
            generando = false;
            btnGenerar.disabled = false;
            btnGenerar.textContent = 'Generar otras propuestas';
        }
    };

    btnGenerar.addEventListener('click', generar);
    if (tituloActual) {
        generar();
    } else {
        estado.textContent = 'Escribe primero el título del concurso para poder generar la descripción.';
        estado.className = 'comcons-gen-desc-estado error';
    }
}

const CONDICIONES_BASE = {
    generos: ['Retrato', 'Paisaje / paisajismo', 'Figura humana', 'Naturaleza muerta', 'Escena costumbrista', 'Abstracción', 'Otra'],
    tecnicasFisico: ['Óleo', 'Acrílico', 'Acuarela', 'Gouache', 'Pastel / tiza pastel', 'Lápiz grafito', 'Carboncillo', 'Dibujo a claroscuro', 'Crayón', 'Collage', 'Técnica mixta', 'Fotografía', 'Escultura', 'Cerámica', 'Otra'],
    tecnicasDigital: ['Ilustración digital', 'Pintura digital', 'Modelado 3D', 'Fotografía digital', 'Video / animación', 'Collage digital', 'Técnica mixta digital', 'Arte sonoro digital', 'Otra'],
    soportesFisico: ['Lienzo', 'Papel', 'Madera', 'Cartón', 'Metal', 'Muro', 'Otro'],
    soportesDigital: ['Archivo digital', 'Vectorial', 'Render 3D', 'Video', 'Audio', 'Otro'],
    formatosFisico: ['Bidimensional (2D)', 'Tridimensional (3D)', 'Fotografía', 'Instalación'],
    formatosDigital: ['Imagen 2D', 'Modelado 3D', 'Fotografía digital', 'Video / animación', 'Instalación digital'],
    presentacionFisico: ['Obra original', 'Autoría propia', 'Obra firmada', 'Sin firma', 'Con marco', 'Sin marco', 'Dípticos / trípticos permitidos'],
    presentacionDigital: ['Obra original', 'Autoría propia', 'Firma digital o seudónimo', 'Sin firma', 'Alta resolución', 'Serie / díptico digital permitido'],
    lenguajes: ['Figurativo', 'Abstracto', 'Realista', 'Impresionista', 'Expresionista', 'Surrealista', 'Cubista', 'Minimalista', 'Conceptual', 'Experimental']
};

function opcionesCondicionesPorTipo(tipo) {
    const esDigital = tipo === 'digital';
    return {
        generos: CONDICIONES_BASE.generos,
        tecnicas: esDigital ? CONDICIONES_BASE.tecnicasDigital : CONDICIONES_BASE.tecnicasFisico,
        soportes: esDigital ? CONDICIONES_BASE.soportesDigital : CONDICIONES_BASE.soportesFisico,
        formatos: esDigital ? CONDICIONES_BASE.formatosDigital : CONDICIONES_BASE.formatosFisico,
        presentacion: esDigital ? CONDICIONES_BASE.presentacionDigital : CONDICIONES_BASE.presentacionFisico,
        lenguajes: CONDICIONES_BASE.lenguajes
    };
}

function normalizarCondicionesObrasForm(raw) {
    let obj = raw;
    if (typeof obj === 'string') {
        try { obj = JSON.parse(obj); } catch (e) { obj = null; }
    }
    const base = {
        generos: [], genero_libre: false, genero_otra: '',
        tecnicas: [], tecnica_libre: false, tecnica_otra: '',
        soportes: [], soporte_libre: false, soporte_otro: '',
        formatos: [], formato_libre: false,
        lenguajes: [], lenguaje_libre: false,
        medidas: { min_ancho_cm: null, max_ancho_cm: null, min_alto_cm: null, max_alto_cm: null, profundidad_max_cm: null, peso_max_kg: null },
        presentacion: [], max_obras: null, requisitos_digitales: '', notas: ''
    };
    if (!obj || typeof obj !== 'object') return base;
    const arr = (v) => Array.isArray(v) ? v.map((x) => String(x || '').trim()).filter(Boolean) : [];
    base.generos = arr(obj.generos);
    base.genero_libre = !!obj.genero_libre;
    base.genero_otra = String(obj.genero_otra || '');
    base.tecnicas = arr(obj.tecnicas);
    base.tecnica_libre = !!obj.tecnica_libre;
    base.tecnica_otra = String(obj.tecnica_otra || '');
    base.soportes = arr(obj.soportes);
    base.soporte_libre = !!obj.soporte_libre;
    base.soporte_otro = String(obj.soporte_otro || '');
    base.formatos = arr(obj.formatos);
    base.formato_libre = !!obj.formato_libre;
    base.lenguajes = arr(obj.lenguajes);
    base.lenguaje_libre = !!obj.lenguaje_libre;
    const m = obj.medidas && typeof obj.medidas === 'object' ? obj.medidas : {};
    Object.keys(base.medidas).forEach((k) => {
        const val = m[k];
        base.medidas[k] = (val === null || val === undefined || val === '' || !Number.isFinite(Number(val))) ? null : Number(val);
    });
    base.presentacion = arr(obj.presentacion);
    base.max_obras = (obj.max_obras != null && Number.isFinite(Number(obj.max_obras))) ? Number(obj.max_obras) : null;
    base.requisitos_digitales = String(obj.requisitos_digitales || '');
    base.notas = String(obj.notas || '');
    return base;
}

function htmlChipsCondicion(grupo, opciones, seleccionados, libre, textoLibre) {
    const sel = new Set(seleccionados || []);
    const chips = opciones.map((op) => {
        const activo = sel.has(op);
        return `<button type="button" class="comcons-cond-chip${activo ? ' activo' : ''}" data-cond-grupo="${grupo}" data-cond-valor="${escapeHtml(op)}" aria-pressed="${activo ? 'true' : 'false'}">${escapeHtml(op)}</button>`;
    }).join('');
    const chipLibre = textoLibre ? `<button type="button" class="comcons-cond-chip comcons-cond-chip-libre${libre ? ' activo' : ''}" data-cond-grupo="${grupo}" data-cond-libre="1" data-cond-valor="__libre__" aria-pressed="${libre ? 'true' : 'false'}">${escapeHtml(textoLibre)}</button>` : '';
    return chipLibre + chips;
}

function actualizarChipsCondiciones(form, tipo, estado) {
    if (!form) return;
    const op = opcionesCondicionesPorTipo(tipo || 'fisico');
    const actual = estado || {};
    const grupos = [
        ['generos', 'generos', op.generos, actual.generos, actual.genero_libre, 'Cualquier género'],
        ['tecnicas', 'tecnicas', op.tecnicas, actual.tecnicas, actual.tecnica_libre, 'Técnica libre'],
        ['soportes', 'soportes', op.soportes, actual.soportes, actual.soporte_libre, 'Soporte libre'],
        ['formatos', 'formatos', op.formatos, actual.formatos, actual.formato_libre, 'Formato libre'],
        ['lenguajes', 'lenguajes', op.lenguajes, actual.lenguajes, actual.lenguaje_libre, 'Lenguaje libre'],
        ['presentacion', 'presentacion', op.presentacion, actual.presentacion, false, '']
    ];
    grupos.forEach(([, dataKey, opciones, seleccionados, libre, textoLibre]) => {
        const cont = form.querySelector(`[data-cond-chips="${dataKey}"]`);
        if (cont) cont.innerHTML = htmlChipsCondicion(dataKey, opciones, seleccionados || [], !!libre, textoLibre);
    });
    const etSoporte = form.querySelector('#comcons-cond-soporte-etiqueta');
    if (etSoporte) etSoporte.textContent = tipo === 'digital' ? 'Soporte / tipo de archivo' : 'Soporte';
    const otroSoporte = form.querySelector('[name="cond_soporte_otro"]');
    if (otroSoporte) otroSoporte.placeholder = tipo === 'digital' ? 'Ej.: SVG, MP4, OBJ...' : 'Ej.: Vidrio, tela...';
}

function leerCondicionesObrasForm(form) {
    if (!form) return null;
    const grupo = (nombre) => Array.from(form.querySelectorAll(`.comcons-cond-chip.activo[data-cond-grupo="${nombre}"]`))
        .filter((b) => b.getAttribute('data-cond-libre') !== '1')
        .map((b) => b.getAttribute('data-cond-valor') || '').filter(Boolean);
    const libre = (nombre) => !!form.querySelector(`.comcons-cond-chip.activo[data-cond-grupo="${nombre}"][data-cond-libre="1"]`);
    const val = (name) => {
        const el = form.querySelector(`[name="${name}"]`);
        return el ? String(el.value || '').trim() : '';
    };
    const num = (name) => {
        const raw = val(name);
        if (raw === '') return null;
        const n = Number(raw);
        return Number.isFinite(n) && n >= 0 ? n : null;
    };
    return {
        generos: grupo('generos'), genero_libre: libre('generos'), genero_otra: val('cond_genero_otra'),
        tecnicas: grupo('tecnicas'), tecnica_libre: libre('tecnicas'), tecnica_otra: val('cond_tecnica_otra'),
        soportes: grupo('soportes'), soporte_libre: libre('soportes'), soporte_otro: val('cond_soporte_otro'),
        formatos: grupo('formatos'), formato_libre: libre('formatos'),
        lenguajes: grupo('lenguajes'), lenguaje_libre: libre('lenguajes'),
        medidas: {
            min_ancho_cm: num('cond_min_ancho'), max_ancho_cm: num('cond_max_ancho'),
            min_alto_cm: num('cond_min_alto'), max_alto_cm: num('cond_max_alto'),
            profundidad_max_cm: num('cond_profundidad_max'), peso_max_kg: num('cond_peso_max')
        },
        presentacion: grupo('presentacion')
    };
}

function htmlCondicionesObrasPublico(raw) {
    if (!raw) return '';
    const c = normalizarCondicionesObrasForm(raw);
    const filas = [];
    const unir = (arr) => (arr || []).filter(Boolean).join(', ');
    const conLibre = (libre, arr, otra) => {
        const partes = [];
        if (libre) partes.push('Libre');
        const lista = unir(arr);
        if (lista) partes.push(lista);
        if (otra) partes.push(otra);
        return partes.join(' · ');
    };
    const g = conLibre(c.genero_libre, c.generos, c.genero_otra);
    if (g) filas.push(['Género', g]);
    const t = conLibre(c.tecnica_libre, c.tecnicas, c.tecnica_otra);
    if (t) filas.push(['Técnica', t]);
    const s = conLibre(c.soporte_libre, c.soportes, c.soporte_otro);
    if (s) filas.push(['Soporte', s]);
    const f = conLibre(c.formato_libre, c.formatos, '');
    if (f) filas.push(['Formato', f]);
    const l = conLibre(c.lenguaje_libre, c.lenguajes, '');
    if (l) filas.push(['Lenguaje visual', l]);
    const m = c.medidas || {};
    const medidas = [];
    if (m.min_ancho_cm != null && m.max_ancho_cm != null) medidas.push('Ancho: ' + m.min_ancho_cm + '–' + m.max_ancho_cm + ' cm');
    else if (m.min_ancho_cm != null) medidas.push('Ancho mínimo: ' + m.min_ancho_cm + ' cm');
    else if (m.max_ancho_cm != null) medidas.push('Ancho máximo: ' + m.max_ancho_cm + ' cm');
    if (m.min_alto_cm != null && m.max_alto_cm != null) medidas.push('Alto: ' + m.min_alto_cm + '–' + m.max_alto_cm + ' cm');
    else if (m.min_alto_cm != null) medidas.push('Alto mínimo: ' + m.min_alto_cm + ' cm');
    else if (m.max_alto_cm != null) medidas.push('Alto máximo: ' + m.max_alto_cm + ' cm');
    if (m.profundidad_max_cm != null) medidas.push('Profundidad máxima: ' + m.profundidad_max_cm + ' cm');
    if (m.peso_max_kg != null) medidas.push('Peso máximo: ' + m.peso_max_kg + ' kg');
    if (medidas.length) filas.push(['Medidas', medidas.join(' · ')]);
    const pres = unir(c.presentacion);
    if (pres) filas.push(['Presentación', pres]);
    if (!filas.length) return '';
    return `<div class="comcons-bloque comcons-condiciones-obras" id="comcons-condiciones-obras">
        <h3>Condiciones de las obras</h3>
        <div class="comcons-cond-publico">
            ${filas.map(([etiqueta, valor]) => `<div class="comcons-cond-publico-fila"><span>${escapeHtml(etiqueta)}</span><strong>${textoConSaltos(String(valor))}</strong></div>`).join('')}
        </div>
    </div>`;
}

function htmlProcesoConcurso(comcon) {
    const ahora = Date.now();
    const ms = (v) => {
        if (!v) return null;
        const d = new Date(v);
        return isNaN(d.getTime()) ? null : d.getTime();
    };
    const fechaTxt = (v) => v ? formatearFechaHora(v) : 'Por definir';
    const rangoTxt = (ini, fin) => {
        if (!ini && !fin) return 'Por definir';
        return `${fechaTxt(ini)} — ${fechaTxt(fin)}`;
    };
    const etapas = [
        {
            n: '01',
            titulo: 'Inscripciones',
            detalle: 'Recepción y verificación de obras participantes.',
            tipo: 'rango',
            inicio: ms(comcon.fecha_apertura),
            fin: ms(comcon.fecha_cierre),
            fechas: rangoTxt(comcon.fecha_apertura, comcon.fecha_cierre)
        },
        {
            n: '02',
            titulo: 'Finalistas',
            detalle: 'El jurado evalúa las obras y publica hasta 15 finalistas.',
            tipo: 'fecha',
            fecha: ms(comcon.fecha_finalistas),
            fechas: fechaTxt(comcon.fecha_finalistas)
        },
        {
            n: '03',
            titulo: 'Votación',
            detalle: 'Jurado 60 % · Comunidad 20 % · Participantes 20 %.',
            tipo: 'rango',
            inicio: ms(comcon.fecha_votacion_inicio),
            fin: ms(comcon.fecha_votacion_fin),
            fechas: rangoTxt(comcon.fecha_votacion_inicio, comcon.fecha_votacion_fin)
        },
        {
            n: '04',
            titulo: 'Resultados',
            detalle: 'Publicación de ganadores y entrega del pozo acumulado.',
            tipo: 'fecha',
            esResultado: true,
            fecha: ms(comcon.fecha_resultados),
            fechas: fechaTxt(comcon.fecha_resultados)
        }
    ];
    const estadoEtapa = (etapa) => {
        if (String(comcon.estado || '') === 'cancelado') return { clase: 'cancelado', texto: 'Cancelado' };
        if (String(comcon.estado || '') === 'finalizado') return { clase: 'completado', texto: 'Completado' };
        if (etapa.tipo === 'rango') {
            if (etapa.inicio == null && etapa.fin == null) return { clase: 'por-definir', texto: 'Por definir' };
            if (etapa.inicio != null && ahora < etapa.inicio) return { clase: 'proximo', texto: 'Próximo' };
            if (etapa.fin != null && ahora > etapa.fin) return { clase: 'completado', texto: 'Completado' };
            return { clase: 'actual', texto: 'En curso' };
        }
        if (etapa.fecha == null) return { clase: 'por-definir', texto: 'Por definir' };
        if (ahora >= etapa.fecha) {
            if (etapa.esResultado && comcon.fase !== 'finalizado') return { clase: 'actual', texto: 'Por publicar' };
            return { clase: 'completado', texto: 'Completado' };
        }
        if (etapa.esResultado && comcon.fase === 'en_deliberacion') return { clase: 'actual', texto: 'En deliberación' };
        return { clase: 'proximo', texto: 'Próximo' };
    };
    return `<div class="comcons-bloque comcons-proceso" id="comcons-proceso">
        <h3>Proceso del concurso</h3>
        <p class="comcons-proceso-intro">Fechas y etapas del proceso de evaluación. La votación comunitaria y de participantes se realiza únicamente dentro de las fechas indicadas.</p>
        <div class="comcons-proceso-lista">
            ${etapas.map((etapa) => {
                const est = estadoEtapa(etapa);
                return `<div class="comcons-proceso-etapa estado-${est.clase}">
                    <span class="comcons-proceso-num" aria-hidden="true">${etapa.n}</span>
                    <div class="comcons-proceso-texto">
                        <div class="comcons-proceso-fila">
                            <strong>${escapeHtml(etapa.titulo)}</strong>
                            <span class="comcons-proceso-estado">${escapeHtml(est.texto)}</span>
                        </div>
                        <span class="comcons-proceso-fechas">${escapeHtml(etapa.fechas)}</span>
                        <span class="comcons-proceso-detalle">${escapeHtml(etapa.detalle)}</span>
                    </div>
                </div>`;
            }).join('')}
        </div>
    </div>`;
}

function pintarFormularioConcurso(cont, concurso) {
    const wrap = cont.querySelector('#comcons-admin-form-wrap');
    if (!wrap) return;
    const esNuevo = !concurso;
    const c = concurso || {
        titulo: '', tipo: 'digital', estado: 'borrador', descripcion: '', bases: '',
        lugar: '', portada_url: '', precio_inscripcion_centavos: 500, porcentaje_pozo: 50,
        permite_preinscripcion: true, min_participantes: 20,
        visible: 1, fecha_apertura: null, fecha_cierre: null, fecha_finalistas: null, fecha_votacion_inicio: null, fecha_votacion_fin: null, fecha_resultados: null
    };
    const v = (x) => escapeHtml(String(x == null ? '' : x));
    wrap.innerHTML = `
        <form id="comcons-admin-form" class="comcons-form comcons-admin-form comcons-admin-form-premium">
            <div class="comcons-admin-wizard-top">
                <span class="comcons-admin-wizard-paso" id="comcons-admin-paso-indicador">Paso 1 de 3 · Datos</span>
                <div class="comcons-admin-wizard-acciones">
                    <button type="button" class="comcons-admin-wizard-btn" id="comcons-admin-paso-prev" aria-label="Paso anterior" hidden>
                        <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"></path><path d="m12 19-7-7 7-7"></path></svg>
                    </button>
                    <button type="button" class="comcons-admin-wizard-btn" id="comcons-admin-cancelar-form" aria-label="Cerrar formulario">
                        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>
                    </button>
                </div>
            </div>
            <div class="comcons-admin-progreso" aria-hidden="true"><span id="comcons-admin-progreso-barra"></span></div>

            <section class="comcons-form-seccion comcons-form-paso" data-paso="1">
                <div class="comcons-admin-wizard-cabecera">
                    <h3 class="comcons-admin-wizard-titulo">Datos del concurso</h3>
                    <p class="comcons-admin-wizard-sub">Elige el título, la modalidad de la obra y el estado con el que aparecerá el concurso.</p>
                </div>
                <div class="comcons-form-grid comcons-form-grid-titulo">
                    <label class="comcons-campo"><span>Título *</span><input name="titulo" type="text" required maxlength="200" value="${v(c.titulo)}" placeholder="Nombre del concurso"></label>
                    <div class="comcons-campo"><span>Modalidad de la obra</span>
                        <select id="comcons-admin-tipo" name="tipo">
                            <option value="digital"${c.tipo === 'digital' ? ' selected' : ''}>Digital</option>
                            <option value="fisico"${c.tipo === 'fisico' ? ' selected' : ''}>Físico</option>
                        </select>
                    </div>
                    <div class="comcons-campo"><span>Estado</span>
                        <select id="comcons-admin-estado" name="estado">
                            ${[['borrador', 'Borrador'], ['publicado', 'Publicado'], ['cerrado', 'Cerrado'], ['finalizado', 'Finalizado']].map(([valor, etiqueta]) => `<option value="${valor}"${c.estado === valor ? ' selected' : ''}>${etiqueta}</option>`).join('')}
                        </select>
                    </div>
                </div>
            </section>

            <section class="comcons-form-seccion comcons-form-paso" data-paso="2" hidden>
                <div class="comcons-admin-wizard-cabecera">
                    <h3 class="comcons-admin-wizard-titulo">Descripción</h3>
                    <p class="comcons-admin-wizard-sub">Cuenta de qué trata el concurso y qué pueden esperar los artistas.</p>
                </div>
                <div class="comcons-campo comcons-campo-descripcion">
                    <div class="comcons-desc-campo-cabecera">
                        <span>Descripción del concurso</span>
                        <button type="button" class="comcons-btn-generar-descripcion comcons-btn-generar-descripcion-icono" id="comcons-btn-generar-descripcion" aria-label="Generar descripción con IA" title="Generar descripción con IA">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.8 4.9L18.7 9.7l-4.9 1.8L12 16.4l-1.8-4.9L5.3 9.7l4.9-1.8L12 3Z"></path><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z"></path></svg>
                        </button>
                    </div>
                    <textarea name="descripcion" rows="8" maxlength="10000" placeholder="Describe el concurso...">${v(c.descripcion)}</textarea>
                </div>
            </section>

            <section class="comcons-form-seccion comcons-form-paso" data-paso="3" hidden>
                <div class="comcons-admin-wizard-cabecera">
                    <h3 class="comcons-admin-wizard-titulo">Condiciones de las obras</h3>
                    <p class="comcons-admin-wizard-sub">Define género, técnica, lenguaje visual, soporte, formato y medidas. Puedes dejar todo vacío si el concurso es libre.</p>
                </div>
                ${(() => {
                    const cond = normalizarCondicionesObrasForm(c.condiciones_obras);
                    const op = opcionesCondicionesPorTipo(c.tipo || 'fisico');
                    return `
                <div class="comcons-cond-subtabs" role="tablist" aria-label="Secciones de condiciones de las obras">
                    <button type="button" class="comcons-cond-subtab activo" data-cond-tab="tipo" role="tab" id="comcons-cond-tab-tipo" aria-selected="true" aria-controls="comcons-cond-panel-tipo">Tipo y técnica</button>
                    <button type="button" class="comcons-cond-subtab" data-cond-tab="soporte" role="tab" id="comcons-cond-tab-soporte" aria-selected="false" aria-controls="comcons-cond-panel-soporte">Soporte</button>
                    <button type="button" class="comcons-cond-subtab" data-cond-tab="medidas" role="tab" id="comcons-cond-tab-medidas" aria-selected="false" aria-controls="comcons-cond-panel-medidas">Medidas</button>
                </div>
                <div class="comcons-cond-panel" data-cond-panel="tipo" role="tabpanel" aria-labelledby="comcons-cond-tab-tipo">
                    <div class="comcons-cond-bloque">
                        <span class="comcons-cond-etiqueta">Género artístico</span>
                        <div class="comcons-cond-chips" data-cond-chips="generos">${htmlChipsCondicion('generos', op.generos, cond.generos, cond.genero_libre, 'Cualquier género')}</div>
                        <label class="comcons-campo comcons-cond-otro"><span>Otro género (si aplica)</span><input name="cond_genero_otra" type="text" maxlength="120" value="${v(cond.genero_otra)}" placeholder="Ej.: Arte textil, performance..."></label>
                    </div>
                    <div class="comcons-cond-bloque">
                        <span class="comcons-cond-etiqueta">Técnica / medio</span>
                        <div class="comcons-cond-chips" data-cond-chips="tecnicas">${htmlChipsCondicion('tecnicas', op.tecnicas, cond.tecnicas, cond.tecnica_libre, 'Técnica libre')}</div>
                        <label class="comcons-campo comcons-cond-otro"><span>Otra técnica (si aplica)</span><input name="cond_tecnica_otra" type="text" maxlength="120" value="${v(cond.tecnica_otra)}" placeholder="Ej.: Serigrafía, xilografía..."></label>
                    </div>
                    <div class="comcons-cond-bloque">
                        <span class="comcons-cond-etiqueta">Lenguaje visual (opcional)</span>
                        <div class="comcons-cond-chips" data-cond-chips="lenguajes">${htmlChipsCondicion('lenguajes', op.lenguajes, cond.lenguajes, cond.lenguaje_libre, 'Lenguaje libre')}</div>
                    </div>
                </div>
                <div class="comcons-cond-panel" data-cond-panel="soporte" role="tabpanel" aria-labelledby="comcons-cond-tab-soporte" hidden>
                    <div class="comcons-cond-bloque">
                        <span class="comcons-cond-etiqueta" id="comcons-cond-soporte-etiqueta">${c.tipo === 'digital' ? 'Soporte / tipo de archivo' : 'Soporte'}</span>
                        <div class="comcons-cond-chips" data-cond-chips="soportes">${htmlChipsCondicion('soportes', op.soportes, cond.soportes, cond.soporte_libre, 'Soporte libre')}</div>
                        <label class="comcons-campo comcons-cond-otro"><span>Otro soporte (si aplica)</span><input name="cond_soporte_otro" type="text" maxlength="120" value="${v(cond.soporte_otro)}" placeholder="${c.tipo === 'digital' ? 'Ej.: SVG, MP4, OBJ...' : 'Ej.: Vidrio, tela...'}"></label>
                    </div>
                    <div class="comcons-cond-bloque">
                        <span class="comcons-cond-etiqueta">Formato</span>
                        <div class="comcons-cond-chips" data-cond-chips="formatos">${htmlChipsCondicion('formatos', op.formatos, cond.formatos, cond.formato_libre, 'Formato libre')}</div>
                    </div>
                </div>
                <div class="comcons-cond-panel" data-cond-panel="medidas" role="tabpanel" aria-labelledby="comcons-cond-tab-medidas" hidden>
                    <div class="comcons-cond-bloque">
                        <span class="comcons-cond-etiqueta">Medidas permitidas (opcional)</span>
                        <div class="comcons-form-grid comcons-cond-medidas">
                            <label class="comcons-campo"><span>Ancho mínimo (cm)</span><input name="cond_min_ancho" type="number" min="0" step="0.1" value="${cond.medidas.min_ancho_cm != null ? v(cond.medidas.min_ancho_cm) : ''}" placeholder="Opcional"></label>
                            <label class="comcons-campo"><span>Ancho máximo (cm)</span><input name="cond_max_ancho" type="number" min="0" step="0.1" value="${cond.medidas.max_ancho_cm != null ? v(cond.medidas.max_ancho_cm) : ''}" placeholder="Opcional"></label>
                            <label class="comcons-campo"><span>Alto mínimo (cm)</span><input name="cond_min_alto" type="number" min="0" step="0.1" value="${cond.medidas.min_alto_cm != null ? v(cond.medidas.min_alto_cm) : ''}" placeholder="Opcional"></label>
                            <label class="comcons-campo"><span>Alto máximo (cm)</span><input name="cond_max_alto" type="number" min="0" step="0.1" value="${cond.medidas.max_alto_cm != null ? v(cond.medidas.max_alto_cm) : ''}" placeholder="Opcional"></label>
                            <label class="comcons-campo"><span>Profundidad máxima (cm)</span><input name="cond_profundidad_max" type="number" min="0" step="0.1" value="${cond.medidas.profundidad_max_cm != null ? v(cond.medidas.profundidad_max_cm) : ''}" placeholder="Opcional"></label>
                            <label class="comcons-campo"><span>Peso máximo (kg)</span><input name="cond_peso_max" type="number" min="0" step="0.1" value="${cond.medidas.peso_max_kg != null ? v(cond.medidas.peso_max_kg) : ''}" placeholder="Opcional"></label>
                        </div>
                    </div>
                    <div class="comcons-cond-bloque">
                        <span class="comcons-cond-etiqueta">Presentación</span>
                        <div class="comcons-cond-chips" data-cond-chips="presentacion">${htmlChipsCondicion('presentacion', op.presentacion, cond.presentacion, false, '')}</div>
                    </div>
                </div>
`;
                })()}
            </section>

            <section class="comcons-form-seccion comcons-form-paso" data-paso="4" hidden>
                <div class="comcons-admin-wizard-cabecera">
                    <h3 class="comcons-admin-wizard-titulo">Fechas</h3>
                    <p class="comcons-admin-wizard-sub">Define la apertura, el cierre y la fecha de resultados.</p>
                </div>
                <div class="comcons-fechas-subtabs" role="tablist" aria-label="Etapas del proceso del concurso">
                    <button type="button" class="comcons-fechas-subtab activo" data-fecha-tab="inscripciones" role="tab" id="comcons-fecha-tab-inscripciones" aria-selected="true" aria-controls="comcons-fecha-panel-inscripciones">Inscripciones</button>
                    <button type="button" class="comcons-fechas-subtab" data-fecha-tab="finalistas" role="tab" id="comcons-fecha-tab-finalistas" aria-selected="false" aria-controls="comcons-fecha-panel-finalistas">Finalistas</button>
                    <button type="button" class="comcons-fechas-subtab" data-fecha-tab="votacion" role="tab" id="comcons-fecha-tab-votacion" aria-selected="false" aria-controls="comcons-fecha-panel-votacion">Votación</button>
                    <button type="button" class="comcons-fechas-subtab" data-fecha-tab="resultados" role="tab" id="comcons-fecha-tab-resultados" aria-selected="false" aria-controls="comcons-fecha-panel-resultados">Resultados</button>
                </div>
                <div class="comcons-fechas-panel" data-fecha-panel="inscripciones" role="tabpanel" aria-labelledby="comcons-fecha-tab-inscripciones">
                    <div class="comcons-form-grid comcons-form-grid-fechas">
                        ${htmlCampoFechaAdmin('fecha_apertura', 'Apertura', c.fecha_apertura)}
                        ${htmlCampoFechaAdmin('fecha_cierre', 'Cierre', c.fecha_cierre)}
                    </div>
                </div>
                <div class="comcons-fechas-panel comcons-fechas-panel-sola" data-fecha-panel="finalistas" role="tabpanel" aria-labelledby="comcons-fecha-tab-finalistas" hidden>
                    <div class="comcons-form-grid comcons-form-grid-fechas">
                        ${htmlCampoFechaAdmin('fecha_finalistas', 'Publicación de finalistas', c.fecha_finalistas)}
                    </div>
                </div>
                <div class="comcons-fechas-panel" data-fecha-panel="votacion" role="tabpanel" aria-labelledby="comcons-fecha-tab-votacion" hidden>
                    <div class="comcons-form-grid comcons-form-grid-fechas">
                        ${htmlCampoFechaAdmin('fecha_votacion_inicio', 'Apertura de votación', c.fecha_votacion_inicio)}
                        ${htmlCampoFechaAdmin('fecha_votacion_fin', 'Cierre de votación', c.fecha_votacion_fin)}
                    </div>
                </div>
                <div class="comcons-fechas-panel comcons-fechas-panel-sola" data-fecha-panel="resultados" role="tabpanel" aria-labelledby="comcons-fecha-tab-resultados" hidden>
                    <div class="comcons-form-grid comcons-form-grid-fechas">
                        ${htmlCampoFechaAdmin('fecha_resultados', 'Publicación de resultados', c.fecha_resultados)}
                    </div>
                </div>
                <div class="comcons-proceso-info">
                    <div class="comcons-proceso-info-head">
                        <div class="comcons-proceso-info-titulos">
                            <span class="comcons-proceso-info-eyebrow">Etapas y evaluación</span>
                            <strong>Proceso del concurso</strong>
                        </div>
                        <span class="comcons-proceso-info-badge">4 etapas</span>
                    </div>
                    <div class="comcons-proceso-info-pasos">
                        <div class="comcons-proceso-info-paso">
                            <span class="comcons-proceso-info-num" aria-hidden="true">01</span>
                            <div>
                                <strong>Inscripciones</strong>
                                <p>Subida y verificación de obras.</p>
                            </div>
                        </div>
                        <div class="comcons-proceso-info-paso">
                            <span class="comcons-proceso-info-num" aria-hidden="true">02</span>
                            <div>
                                <strong>Finalistas</strong>
                                <p>Hasta 15 obras seleccionadas por el jurado.</p>
                            </div>
                        </div>
                        <div class="comcons-proceso-info-paso">
                            <span class="comcons-proceso-info-num" aria-hidden="true">03</span>
                            <div>
                                <strong>Votación</strong>
                                <p>Solo dentro de las fechas indicadas.</p>
                            </div>
                        </div>
                        <div class="comcons-proceso-info-paso">
                            <span class="comcons-proceso-info-num" aria-hidden="true">04</span>
                            <div>
                                <strong>Resultados</strong>
                                <p>Ganadores y entrega del pozo acumulado.</p>
                            </div>
                        </div>
                    </div>
                    <div class="comcons-proceso-pesos" aria-label="Ponderación de la evaluación">
                        <div class="comcons-proceso-peso">
                            <span>Jurado</span>
                            <strong>60 %</strong>
                            <i aria-hidden="true"><b style="width:60%"></b></i>
                        </div>
                        <div class="comcons-proceso-peso">
                            <span>Comunidad</span>
                            <strong>20 %</strong>
                            <i aria-hidden="true"><b style="width:20%"></b></i>
                        </div>
                        <div class="comcons-proceso-peso">
                            <span>Participantes</span>
                            <strong>20 %</strong>
                            <i aria-hidden="true"><b style="width:20%"></b></i>
                        </div>
                    </div>
                    <p class="comcons-proceso-info-nota">Orden obligatorio de las seis fechas: apertura → cierre → finalistas → votación → resultados.</p>
                </div>
            </section>

            <section class="comcons-form-seccion comcons-form-paso" data-paso="5" hidden>
                <div class="comcons-admin-wizard-cabecera">
                    <h3 class="comcons-admin-wizard-titulo">Inscripción</h3>
                    <p class="comcons-admin-wizard-sub">Configura el precio, el pozo de premios y las opciones de participación.</p>
                </div>
                <div class="comcons-form-grid comcons-form-grid-numeros">
                    <label class="comcons-campo comcons-campo-ancho"><span>Precio (USD)</span><input name="precio" type="number" min="0" step="0.01" value="${(Number(c.precio_inscripcion_centavos || 500) / 100).toFixed(2)}"></label>
                    <label class="comcons-campo"><span>% para el pozo</span><input name="porcentaje" type="number" min="0" max="100" step="1" value="${Number(c.porcentaje_pozo || 0)}"></label>
                    <label class="comcons-campo"><span>Mínimo</span><input name="min_participantes" type="number" min="0" step="1" value="${Number(c.min_participantes || 0)}"></label>
                </div>
                <div class="comcons-form-grid comcons-form-grid-opciones comcons-form-grid-opciones-dos">
                    <div class="comcons-campo comcons-campo-opcion">
                        <span>Preinscripción</span>
                        <label class="comcons-opcion-tile">
                            <input name="permite_preinscripcion" type="checkbox"${c.permite_preinscripcion ? ' checked' : ''}>
                            <span class="comcons-switch" aria-hidden="true"></span>
                            <span class="comcons-opcion-tile-estado"><span class="on">Activa</span><span class="off">Inactiva</span></span>
                        </label>
                    </div>
                    <div class="comcons-campo comcons-campo-opcion">
                        <span>Visible</span>
                        <label class="comcons-opcion-tile">
                            <input name="visible" type="checkbox"${c.visible ? ' checked' : ''}>
                            <span class="comcons-switch" aria-hidden="true"></span>
                            <span class="comcons-opcion-tile-estado"><span class="on">Visible</span><span class="off">Oculta</span></span>
                        </label>
                    </div>
                </div>
                <p class="comcons-ayuda">El ${Number(c.porcentaje_pozo || 0)} % se suma al pozo al verificarse el pago; la obra se sube al abrir el concurso.</p>
                <div class="comcons-premio-auto-info">
                    <strong>Premio automático</strong>
                    <span>El premio es el 100 % del pozo acumulado: inscripciones verificadas + aportes y donaciones al pozo. No hace falta escribir los premios manualmente.</span>
                </div>
            </section>

            <section class="comcons-form-seccion comcons-form-paso" data-paso="6" hidden>
                <div class="comcons-admin-wizard-cabecera">
                    <h3 class="comcons-admin-wizard-titulo">Portada</h3>
                    <p class="comcons-admin-wizard-sub">Elige la imagen que representará el concurso.</p>
                </div>
                <label class="comcons-pago-archivo comcons-admin-portada-card${c.portada_url ? ' con-archivo' : ''}" id="comcons-admin-portada-zona">
                    <input type="file" name="portada" accept="image/*">
                    <span class="comcons-pago-archivo-icono" aria-hidden="true">
                        <svg class="comcons-pago-archivo-icono-subir" xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4"></path><path d="m7 9 5-5 5 5"></path><path d="M4 16v2.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V16"></path></svg>
                        <svg class="comcons-pago-archivo-icono-listo" xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
                    </span>
                    <span class="comcons-pago-archivo-texto">
                        <strong id="comcons-admin-portada-titulo">${c.portada_url ? '¡Portada lista!' : 'Sube la portada del concurso'}</strong>
                        <small id="comcons-admin-portada-subtitulo">${c.portada_url ? '' : 'Toca para seleccionar una imagen'}</small>
                    </span>
                    <span class="comcons-pago-archivo-cta" aria-hidden="true">Seleccionar imagen</span>
                </label>
                <div class="comcons-pago-archivo-acciones${c.portada_url ? '' : ' hidden'}" id="comcons-admin-portada-acciones">
                    <button type="button" class="comcons-pago-accion-archivo" id="comcons-admin-portada-preview" data-portada-preview>Vista previa</button>
                    <button type="button" class="comcons-pago-accion-archivo" data-portada-cambiar>Cambiar imagen</button>
                    <button type="button" class="comcons-pago-accion-archivo comcons-pago-accion-quitar" data-portada-quitar>Quitar imagen</button>
                </div>
                <p class="comcons-pago-nota-discreta">
                    <svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="10" rx="2.5"></rect><path d="M8 10V7a4 4 0 0 1 8 0v3"></path></svg>
                    <span>Se usa en la tarjeta y el detalle del concurso · JPG, PNG o WEBP · máx. 10 MB</span>
                </p>
            </section>

            <section class="comcons-form-seccion comcons-form-paso" data-paso="7" hidden>
                <div class="comcons-admin-wizard-cabecera">
                    <h3 class="comcons-admin-wizard-titulo">Bases del concurso</h3>
                    <p class="comcons-admin-wizard-sub">Estas son las bases universales de Creatio que verán los participantes.</p>
                </div>
                <div class="comcons-admin-bases-preview" id="comcons-admin-bases-preview">
                    <div class="comcons-cargando">Cargando bases universales…</div>
                </div>
                <p class="comcons-ayuda">Las bases son las mismas para todos los concursos y se completan automáticamente con los datos de este concurso. Se pueden editar en Configuración.</p>
            </section>

            <div class="comcons-form-msg" role="alert" aria-live="polite"></div>
            <div class="comcons-form-acciones comcons-admin-form-footer comcons-admin-form-footer-wizard">
                <button type="button" class="comcons-btn comcons-btn-primario" id="comcons-admin-paso-next">Continuar</button>
                <button type="submit" class="comcons-btn comcons-btn-primario hidden" id="comcons-admin-guardar">${esNuevo ? 'Crear concurso' : 'Guardar cambios'}</button>
            </div>
        </form>`;
    const fab = cont.querySelector('#comcons-admin-nuevo');
    if (fab) fab.classList.add('hidden');
    const listaWrap = cont.querySelector('#comcons-admin-lista-wrap');
    if (listaWrap) listaWrap.classList.add('hidden');
    document.body.classList.add('comcons-admin-en-formulario');
    try { window.scrollTo(0, 0); } catch (e) { /* noop */ }
    const form = wrap.querySelector('#comcons-admin-form');
    const cancelar = wrap.querySelector('#comcons-admin-cancelar-form');
    if (cancelar) cancelar.addEventListener('click', () => {
        cerrarFormularioAdmin();
    });
    if (!form) return;
    const btnGenerarDesc = form.querySelector('#comcons-btn-generar-descripcion');
    if (btnGenerarDesc) btnGenerarDesc.addEventListener('click', () => abrirGeneradorDescripcionConcurso(form));
    form.querySelectorAll('[data-cond-tab]').forEach((tabBtn) => {
        tabBtn.addEventListener('click', () => {
            const tab = tabBtn.getAttribute('data-cond-tab') || '';
            form.querySelectorAll('[data-cond-tab]').forEach((b) => {
                const activo = b === tabBtn;
                b.classList.toggle('activo', activo);
                b.setAttribute('aria-selected', activo ? 'true' : 'false');
            });
            form.querySelectorAll('[data-cond-panel]').forEach((panel) => {
                panel.hidden = panel.getAttribute('data-cond-panel') !== tab;
            });
            const pasoVisible = form.querySelector('.comcons-form-paso:not([hidden])');
            if (pasoVisible) {
                try { pasoVisible.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { pasoVisible.scrollTop = 0; }
            }
        });
    });
    form.querySelectorAll('[data-fecha-tab]').forEach((tabBtn) => {
        tabBtn.addEventListener('click', () => {
            const tab = tabBtn.getAttribute('data-fecha-tab') || '';
            form.querySelectorAll('[data-fecha-tab]').forEach((b) => {
                const activo = b === tabBtn;
                b.classList.toggle('activo', activo);
                b.setAttribute('aria-selected', activo ? 'true' : 'false');
            });
            form.querySelectorAll('[data-fecha-panel]').forEach((panel) => {
                panel.hidden = panel.getAttribute('data-fecha-panel') !== tab;
            });
            const pasoVisible = form.querySelector('.comcons-form-paso:not([hidden])');
            if (pasoVisible) {
                try { pasoVisible.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { pasoVisible.scrollTop = 0; }
            }
        });
    });
    form.addEventListener('click', (ev) => {
        const chip = ev.target instanceof Element ? ev.target.closest('.comcons-cond-chip') : null;
        if (!chip || !form.contains(chip)) return;
        const grupo = chip.getAttribute('data-cond-grupo') || '';
        const esLibre = chip.getAttribute('data-cond-libre') === '1';
        const activar = !chip.classList.contains('activo');
        if (esLibre) {
            form.querySelectorAll(`.comcons-cond-chip[data-cond-grupo="${grupo}"]`).forEach((otro) => {
                if (otro !== chip) {
                    otro.classList.remove('activo');
                    otro.setAttribute('aria-pressed', 'false');
                }
            });
            chip.classList.toggle('activo', activar);
            chip.setAttribute('aria-pressed', activar ? 'true' : 'false');
        } else {
            if (activar) {
                const libreBtn = form.querySelector(`.comcons-cond-chip[data-cond-grupo="${grupo}"][data-cond-libre="1"]`);
                if (libreBtn) {
                    libreBtn.classList.remove('activo');
                    libreBtn.setAttribute('aria-pressed', 'false');
                }
            }
            chip.classList.toggle('activo', activar);
            chip.setAttribute('aria-pressed', activar ? 'true' : 'false');
        }
    });
    const selTipoForm = form.querySelector('#comcons-admin-tipo');
    if (selTipoForm) {
        selTipoForm.addEventListener('change', () => {
            const estadoActual = leerCondicionesObrasForm(form);
            actualizarChipsCondiciones(form, selTipoForm.value, estadoActual);
        });
    }

    // Desplegables con el estilo de la página (no el <select> nativo de Android).
    initCustomSelect(form.querySelector('#comcons-admin-tipo'), 'Selecciona modalidad');
    initCustomSelect(form.querySelector('#comcons-admin-estado'), 'Selecciona estado');

    form.querySelectorAll('[data-admin-fecha]').forEach((btnFecha) => {
        btnFecha.addEventListener('click', () => {
            abrirFechaPickerAdmin(
                btnFecha.getAttribute('data-admin-fecha') || '',
                btnFecha.getAttribute('data-etiqueta') || 'Fecha',
                btnFecha
            );
        });
    });

    // Portada: tarjeta animada tipo comprobante + acciones y vista previa de la tarjeta.
    const portadaInput = form.querySelector('[name="portada"]');
    const portadaZona = form.querySelector('#comcons-admin-portada-zona');
    const portadaTitulo = form.querySelector('#comcons-admin-portada-titulo');
    const portadaSubtitulo = form.querySelector('#comcons-admin-portada-subtitulo');
    const portadaAcciones = form.querySelector('#comcons-admin-portada-acciones');
    const portadaPreviewBtn = form.querySelector('[data-portada-preview]');
    const portadaCambiarBtn = form.querySelector('[data-portada-cambiar]');
    const portadaQuitarBtn = form.querySelector('[data-portada-quitar]');
    let portadaObjectUrl = null;
    let portadaQuitada = false;

    const pintarEstadoPortada = (conImagen) => {
        if (portadaZona) portadaZona.classList.toggle('con-archivo', !!conImagen);
        if (portadaTitulo) portadaTitulo.textContent = conImagen ? '¡Portada lista!' : 'Sube la portada del concurso';
        if (portadaSubtitulo) portadaSubtitulo.textContent = conImagen ? '' : 'Toca para seleccionar una imagen';
        if (portadaAcciones) portadaAcciones.classList.toggle('hidden', !conImagen);
    };

    if (portadaInput) {
        portadaInput.addEventListener('change', () => {
            const archivo = portadaInput.files && portadaInput.files[0];
            if (!archivo) return;
            if (archivo.size > 10 * 1024 * 1024) {
                portadaInput.value = '';
                alertaValidacionPago('La portada supera el máximo de 10 MB.', 'error');
                return;
            }
            if (archivo.type && !archivo.type.startsWith('image/')) {
                portadaInput.value = '';
                alertaValidacionPago('La portada debe ser una imagen.', 'error');
                return;
            }
            if (portadaObjectUrl) {
                try { URL.revokeObjectURL(portadaObjectUrl); } catch (e) { /* noop */ }
            }
            try { portadaObjectUrl = URL.createObjectURL(archivo); } catch (e) { portadaObjectUrl = null; }
            portadaQuitada = false;
            pintarEstadoPortada(true);
        });
    }
    if (portadaCambiarBtn && portadaInput) {
        portadaCambiarBtn.addEventListener('click', () => portadaInput.click());
    }
    if (portadaQuitarBtn && portadaInput) {
        portadaQuitarBtn.addEventListener('click', () => {
            portadaInput.value = '';
            if (portadaObjectUrl) {
                try { URL.revokeObjectURL(portadaObjectUrl); } catch (e) { /* noop */ }
            }
            portadaObjectUrl = null;
            portadaQuitada = !!c.portada_url;
            pintarEstadoPortada(false);
        });
    }
    if (portadaPreviewBtn) {
        portadaPreviewBtn.addEventListener('click', () => {
            const urlActual = portadaObjectUrl || (portadaQuitada ? '' : (c.portada_url || ''));
            abrirPreviewTarjetaConcurso(form, c, urlActual);
        });
    }
    // Asistente por pasos (mismo lenguaje visual que el checkout de pago)
    const pasosForm = Array.from(form.querySelectorAll('.comcons-form-paso'));
    const btnPasoPrev = form.querySelector('#comcons-admin-paso-prev');
    const btnPasoNext = form.querySelector('#comcons-admin-paso-next');
    const btnGuardar = form.querySelector('#comcons-admin-guardar');
    const indicadorPaso = form.querySelector('#comcons-admin-paso-indicador');
    const barraProgreso = form.querySelector('#comcons-admin-progreso-barra');
    const msgForm = form.querySelector('.comcons-form-msg');
    const PASOS_TITULO = { 1: 'Datos', 2: 'Descripción', 3: 'Condiciones de las obras', 4: 'Fechas', 5: 'Inscripción', 6: 'Portada', 7: 'Bases' };
    const TOTAL_PASOS = 7;
    let pasoActualForm = 1;

    function enfocarPasoForm() {
        const activo = form.querySelector('.comcons-form-paso:not([hidden])');
        if (!activo) return;
        try { activo.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { activo.scrollTop = 0; }
    }

    function mostrarPasoFormulario(n, conservarMensaje) {
        const paso = Math.min(TOTAL_PASOS, Math.max(1, Number(n) || 1));
        pasoActualForm = paso;
        pasosForm.forEach((sec) => {
            sec.hidden = Number(sec.getAttribute('data-paso')) !== paso;
        });
        if (indicadorPaso) indicadorPaso.textContent = `Paso ${paso} de ${TOTAL_PASOS} · ${PASOS_TITULO[paso]}`;
        if (barraProgreso) barraProgreso.style.width = (paso / TOTAL_PASOS * 100) + '%';
        if (btnPasoPrev) btnPasoPrev.hidden = paso === 1;
        if (btnPasoNext) btnPasoNext.hidden = paso === TOTAL_PASOS;
        if (btnGuardar) {
            btnGuardar.hidden = paso !== TOTAL_PASOS;
            btnGuardar.classList.toggle('hidden', paso !== TOTAL_PASOS);
        }
        if (!conservarMensaje) setMsg(msgForm, '', '');
        if (paso === 7) pintarPreviewBasesFormulario(form, c);
    }

    function validarPasoDatos() {
        const inputTitulo = form.querySelector('[name="titulo"]');
        const titulo = inputTitulo ? inputTitulo.value.trim() : '';
        if (!titulo) {
            alertaValidacionPago('El título es obligatorio.', 'error');
            return false;
        }
        return true;
    }

    function validarPasoFechas() {
        const campo = (name) => {
            const el = form.querySelector(`[name="${name}"]`);
            return el ? el.value : '';
        };
        const ap = campo('fecha_apertura');
        const ci = campo('fecha_cierre');
        const fin = campo('fecha_finalistas');
        const votIni = campo('fecha_votacion_inicio');
        const votFin = campo('fecha_votacion_fin');
        const fr = campo('fecha_resultados');
        const t = (v) => v ? new Date(v).getTime() : null;
        const tAp = t(ap), tCi = t(ci), tFin = t(fin), tVI = t(votIni), tVF = t(votFin), tFr = t(fr);
        if (tAp != null && tCi != null && tAp > tCi) { alertaValidacionPago('La apertura no puede ser posterior al cierre de inscripciones.', 'error'); return false; }
        if ((tVI != null) !== (tVF != null)) { alertaValidacionPago('Debes indicar tanto la apertura como el cierre de la votación.', 'error'); return false; }
        if (tCi != null && tFin != null && tCi > tFin) { alertaValidacionPago('La publicación de finalistas no puede ser anterior al cierre de inscripciones.', 'error'); return false; }
        if (tFin != null && tVI != null && tFin > tVI) { alertaValidacionPago('La publicación de finalistas no puede ser posterior al inicio de la votación.', 'error'); return false; }
        if (tVI != null && tVF != null && tVI >= tVF) { alertaValidacionPago('La apertura de votación debe ser anterior al cierre de votación.', 'error'); return false; }
        if (tVF != null && tFr != null && tVF > tFr) { alertaValidacionPago('El cierre de votación no puede ser posterior a los resultados.', 'error'); return false; }
        if (tFin != null && tFr != null && tFin > tFr) { alertaValidacionPago('La publicación de finalistas no puede ser posterior a los resultados.', 'error'); return false; }
        if (tCi != null && tFr != null && tCi > tFr) { alertaValidacionPago('El cierre de inscripciones no puede ser posterior a los resultados.', 'error'); return false; }
        if (tAp != null && tFr != null && tAp > tFr) { alertaValidacionPago('La apertura no puede ser posterior a los resultados.', 'error'); return false; }
        const estado = (form.querySelector('[name="estado"]') || {}).value || '';
        if (estado === 'publicado' && (!ap || !ci || !fin || !votIni || !votFin || !fr)) {
            alertaValidacionPago('Para publicar el concurso completa las seis fechas del proceso: inscripciones, finalistas, votación y resultados.', 'error');
            return false;
        }
        return true;
    }

    function validarPasoInscripcion() {
        const precio = Number(form.querySelector('[name="precio"]').value);
        const porcentaje = Number(form.querySelector('[name="porcentaje"]').value);
        const permitePre = form.querySelector('[name="permite_preinscripcion"]').checked;
        const minPart = parseInt(form.querySelector('[name="min_participantes"]').value, 10) || 0;
        if (!Number.isFinite(precio) || precio < 0) { alertaValidacionPago('Precio inválido.', 'error'); return false; }
        if (!Number.isFinite(porcentaje) || porcentaje < 0 || porcentaje > 100) { alertaValidacionPago('El porcentaje del pozo debe estar entre 0 y 100.', 'error'); return false; }
        if (!Number.isInteger(minPart) || minPart < 0) { alertaValidacionPago('El mínimo de participantes es inválido.', 'error'); return false; }
        if (minPart > 0 && !permitePre) { alertaValidacionPago('Para exigir un mínimo de participantes debes activar la preinscripción.', 'error'); return false; }
        return true;
    }

    if (btnPasoNext) {
        btnPasoNext.addEventListener('click', () => {
            if (pasoActualForm === 1 && !validarPasoDatos()) return;
            if (pasoActualForm === 4 && !validarPasoFechas()) return;
            if (pasoActualForm === 5 && !validarPasoInscripcion()) return;
            mostrarPasoFormulario(pasoActualForm + 1);
            enfocarPasoForm();
        });
    }
    if (btnPasoPrev) {
        btnPasoPrev.addEventListener('click', () => {
            mostrarPasoFormulario(pasoActualForm - 1);
            enfocarPasoForm();
        });
    }
    mostrarPasoFormulario(1);

    form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const msg = form.querySelector('.comcons-form-msg');
        const btn = btnGuardar || form.querySelector('button[type="submit"]');
        if (!validarPasoDatos()) { mostrarPasoFormulario(1, true); return; }
        if (!validarPasoFechas()) { mostrarPasoFormulario(4, true); return; }
        if (!validarPasoInscripcion()) { mostrarPasoFormulario(5, true); return; }
        const titulo = form.querySelector('[name="titulo"]').value.trim();
        const precio = Number(form.querySelector('[name="precio"]').value);
        const porcentaje = Number(form.querySelector('[name="porcentaje"]').value);
        const permitePre = form.querySelector('[name="permite_preinscripcion"]').checked;
        const minPart = parseInt(form.querySelector('[name="min_participantes"]').value, 10) || 0;
        const ap = form.querySelector('[name="fecha_apertura"]').value;
        const ci = form.querySelector('[name="fecha_cierre"]').value;
        const fin = form.querySelector('[name="fecha_finalistas"]') ? form.querySelector('[name="fecha_finalistas"]').value : '';
        const votIni = form.querySelector('[name="fecha_votacion_inicio"]') ? form.querySelector('[name="fecha_votacion_inicio"]').value : '';
        const votFin = form.querySelector('[name="fecha_votacion_fin"]') ? form.querySelector('[name="fecha_votacion_fin"]').value : '';
        const fr = form.querySelector('[name="fecha_resultados"]').value;
        btn.disabled = true;
        setMsg(msg, 'info', 'Guardando…');
        let portadaUrl = portadaQuitada ? null : (c.portada_url || null);
        try {
            const archivoPortada = form.querySelector('[name="portada"]').files[0];
            if (archivoPortada) {
                setMsg(msg, 'info', 'Subiendo portada…');
                const fd = new FormData();
                fd.append('portada', archivoPortada);
                const up = await subirFormData('/api/admin/comcons/portada', fd);
                portadaUrl = up.url || portadaUrl;
            }
            const payload = {
                titulo,
                tipo: form.querySelector('[name="tipo"]').value,
                estado: form.querySelector('[name="estado"]').value,
                descripcion: form.querySelector('[name="descripcion"]').value,
                condiciones_obras: leerCondicionesObrasForm(form),
                lugar: form.querySelector('[name="lugar"]') ? form.querySelector('[name="lugar"]').value : (c.lugar || ''),
                portada_url: portadaUrl,
                precio_inscripcion_centavos: Math.round(precio * 100),
                porcentaje_pozo: Math.round(porcentaje),
                permite_preinscripcion: permitePre,
                min_participantes: minPart,
                visible: form.querySelector('[name="visible"]').checked,
                fecha_apertura: aISO(ap),
                fecha_cierre: aISO(ci),
                fecha_finalistas: aISO(fin),
                fecha_votacion_inicio: aISO(votIni),
                fecha_votacion_fin: aISO(votFin),
                fecha_resultados: aISO(fr)
            };
            if (esNuevo) {
                await apiRequest('/api/admin/comcons', { method: 'POST', body: JSON.stringify(payload) });
            } else {
                await apiRequest(`/api/admin/comcons/${c.id}`, { method: 'PUT', body: JSON.stringify(payload) });
            }
            adminAviso = { texto: esNuevo ? 'Concurso creado.' : 'Concurso actualizado.', tipo: 'exito' };
            await cargarAdminConcursos();
        } catch (e) {
            alertaValidacionPago(mensajeError(e, 'No se pudo guardar el concurso.'), 'error');
            btn.disabled = false;
        }
    });
}

async function cargarAdminConfig() {
    document.body.classList.remove('comcons-admin-concursos');
    const cont = document.getElementById('comcons-admin-contenido');
    if (!cont) return;
    cont.innerHTML = '<div class="comcons-cargando">Cargando configuración…</div>';
    let config = {};
    try {
        const res = await apiRequest('/api/admin/configuracion-pagos');
        if (res && res.success && res.configuracion) config = res.configuracion;
    } catch (e) {
        cont.innerHTML = `<div class="comcons-aviso error">${escapeHtml(mensajeError(e))}</div>`;
        return;
    }
    const v = (x) => escapeHtml(String(x == null ? '' : x));
    const variablesBases = [
        ['{{titulo}}', 'Título del concurso'],
        ['{{precio}}', 'Precio de inscripción'],
        ['{{porcentaje_pozo}}', 'Porcentaje del pozo'],
        ['{{min_participantes}}', 'Mínimo de participantes'],
        ['{{max_participantes}}', 'Máximo de participantes'],
        ['{{fecha_apertura}}', 'Apertura de inscripciones'],
        ['{{fecha_cierre}}', 'Cierre de inscripciones'],
        ['{{fecha_finalistas}}', 'Publicación de finalistas'],
        ['{{fecha_votacion_inicio}}', 'Apertura de votación'],
        ['{{fecha_votacion_fin}}', 'Cierre de votación'],
        ['{{fecha_resultados}}', 'Resultados'],
        ['{{reparto_premios}}', 'Reparto de premios'],
        ['{{version_bases}}', 'Versión de las bases'],
        ['{{fecha_actualizacion}}', 'Fecha de actualización'],
        ['{{seccion_agradecimientos}}', 'Sección de agradecimientos automática']
    ];
    cont.innerHTML = `
        <div id="comcons-admin-config" class="comcons-form comcons-admin-form comcons-admin-config">
            <div class="comcons-config-acordeon">
                <button type="button" class="comcons-config-acordeon-head" data-config-acordeon="cobro" aria-expanded="false" aria-controls="comcons-config-body-cobro">
                    <span class="comcons-config-acordeon-titulo">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="2.5"></rect><path d="M2.5 10h19"></path></svg>
                        <span>Métodos de cobro</span>
                    </span>
                    <svg class="comcons-config-acordeon-flecha" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </button>
                <div class="comcons-config-acordeon-body" id="comcons-config-body-cobro" hidden>
                    <p class="comcons-ayuda">Configura los métodos con los que recibirás inscripciones y aportes, igual que en tu perfil. La tasa BCV se consulta en vivo; la tasa manual solo se usa como respaldo si BCV no responde.</p>
                    <div class="comcons-cobro-bloque">
                        <div class="comcons-cobro-selector" id="comcons-cobro-selector">
                            <button type="button" class="comcons-cobro-trigger" id="comcons-cobro-trigger" aria-haspopup="listbox" aria-expanded="false" aria-controls="comcons-cobro-dropdown">Elegir método de cobro</button>
                            <div class="comcons-cobro-dropdown" id="comcons-cobro-dropdown" role="listbox" aria-label="Método de cobro"></div>
                        </div>
                        <div class="comcons-cobro-panel" id="comcons-cobro-panel" hidden></div>
                        <div class="comcons-cobro-lista" id="comcons-cobro-lista"></div>
                    </div>
                    <div class="comcons-form-grid">
                        <label class="comcons-campo"><span>Tasa Bs por USD (respaldo manual)</span><input name="tasa_ves_por_usd" type="number" min="0" step="0.01" value="${v(config.tasa_ves_por_usd)}"></label>
                    </div>
                    <div class="comcons-form-acciones comcons-config-acciones">
                        <button type="button" class="comcons-btn comcons-btn-primario comcons-config-guardar" data-guardar-config="metodos">Guardar cambios</button>
                    </div>
                </div>
            </div>

            <div class="comcons-config-acordeon">
                <button type="button" class="comcons-config-acordeon-head" data-config-acordeon="bases" aria-expanded="false" aria-controls="comcons-config-body-bases">
                    <span class="comcons-config-acordeon-titulo">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h8l4 4v14H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"></path><path d="M15 3v4h4"></path><path d="M9 12h6M9 16h6"></path></svg>
                        <span>Bases universales del concurso</span>
                    </span>
                    <svg class="comcons-config-acordeon-flecha" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </button>
                <div class="comcons-config-acordeon-body" id="comcons-config-body-bases" hidden>
                    <p class="comcons-bases-resumen">Estas bases se aplican a todos los concursos. <span>Versión actual: <strong>${v(config.bases_version || '1.0')}</strong>.</span> <span>Si dejas el texto vacío, se usan las bases por defecto.</span></p>
                    <button type="button" class="comcons-bases-vars-toggle" data-bases-vars-toggle aria-expanded="false" aria-controls="comcons-bases-vars">
                        <span class="comcons-bases-vars-toggle-izq">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H7a2 2 0 0 0-2 2v4a2 2 0 0 1-2 2 2 2 0 0 1 2 2v4a2 2 0 0 0 2 2h1"></path><path d="M16 3h1a2 2 0 0 1 2 2v4a2 2 0 0 0 2 2 2 2 0 0 0-2 2v4a2 2 0 0 1-2 2h-1"></path></svg>
                            <span>Variables disponibles</span>
                            <span class="comcons-bases-vars-count">${variablesBases.length}</span>
                        </span>
                        <svg class="comcons-bases-vars-flecha" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
                    </button>
                    <div class="comcons-bases-vars" id="comcons-bases-vars" hidden>
                        <div class="comcons-bases-vars-lista">
                            ${variablesBases.map(([codigo, desc]) => `<div class="comcons-bases-var">
                                <code>${v(codigo)}</code>
                                <span>${v(desc)}</span>
                            </div>`).join('')}
                        </div>
                        <p class="comcons-bases-vars-nota">Al generar las bases, cada variable se sustituye por el dato correspondiente del concurso. <strong>{{seccion_agradecimientos}}</strong> inserta automáticamente la sección de Agradecimientos cuando existen aportes verificados.</p>
                    </div>
                    <label class="comcons-campo"><span>Texto de las bases</span><textarea name="bases_concurso" rows="20" maxlength="50000">${v(config.bases_concurso)}</textarea></label>
                    <div class="comcons-form-acciones comcons-config-acciones">
                        <button type="button" class="comcons-btn comcons-btn-primario comcons-config-guardar" data-guardar-config="bases">Guardar cambios</button>
                    </div>
                </div>
            </div>

            <div class="comcons-config-acordeon">
                <button type="button" class="comcons-config-acordeon-head" data-config-acordeon="jurado" aria-expanded="false" aria-controls="comcons-config-body-jurado">
                    <span class="comcons-config-acordeon-titulo">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M22 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>
                        <span>Seleccionador de jurado</span>
                    </span>
                    <svg class="comcons-config-acordeon-flecha" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </button>
                <div class="comcons-config-acordeon-body" id="comcons-config-body-jurado" hidden>
                    <p class="comcons-ayuda">Habilita o deshabilita usuarios registrados para que puedan formar parte del jurado de los concursos. Los cambios se guardan al instante.</p>
                    <div class="comcons-jurados-resumen" id="comcons-jurados-resumen">Cargando usuarios…</div>
                    <div class="comcons-jurados-buscar-wrap">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.2-3.2"></path></svg>
                        <input type="search" id="comcons-jurados-buscar" class="comcons-jurados-buscar" maxlength="100" placeholder="Buscar usuario por nombre o correo…" autocomplete="off" aria-label="Buscar usuario">
                    </div>
                    <div class="comcons-jurados-lista" id="comcons-jurados-lista">
                        <div class="comcons-jurados-vacio">Cargando usuarios…</div>
                    </div>
                </div>
            </div>
        </div>`;
    const form = cont.querySelector('#comcons-admin-config');
    if (!form) return;

    let juradosIniciados = false;
    let juradosCargadosOk = false;
    let juradosCargando = false;
    form.querySelectorAll('[data-config-acordeon]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const abrir = btn.getAttribute('aria-expanded') !== 'true';
            btn.setAttribute('aria-expanded', abrir ? 'true' : 'false');
            const body = document.getElementById(btn.getAttribute('aria-controls') || '');
            if (body) body.hidden = !abrir;
            if (abrir && btn.getAttribute('data-config-acordeon') === 'jurado' && (!juradosIniciados || (!juradosCargadosOk && !juradosCargando))) {
                juradosIniciados = true;
                cargarUsuariosJurado(inputBuscarJurado ? inputBuscarJurado.value : '');
            }
        });
    });

    // ============================================
    // SELECCIONADOR DE JURADO
    // ============================================
    const inputBuscarJurado = form.querySelector('#comcons-jurados-buscar');
    const listaJurados = form.querySelector('#comcons-jurados-lista');
    const resumenJurados = form.querySelector('#comcons-jurados-resumen');
    let juradosSeq = 0;
    let juradosTimer = null;
    let juradosTotal = 0;
    let juradosHabilitados = 0;

    const actualizarResumenJurados = () => {
        if (!resumenJurados) return;
        const j = Number(juradosHabilitados || 0);
        const t = Number(juradosTotal || 0);
        resumenJurados.textContent = j + (j === 1 ? ' jurado habilitado' : ' jurados habilitados') + ' · ' + t + (t === 1 ? ' usuario verificado' : ' usuarios verificados');
    };

    const pintarUsuariosJurado = (usuarios) => {
        if (!listaJurados) return;
        if (!usuarios || !usuarios.length) {
            listaJurados.innerHTML = '<div class="comcons-jurados-vacio">No se encontraron usuarios con esa búsqueda.</div>';
            return;
        }
        listaJurados.innerHTML = '';
        usuarios.forEach((u) => {
            const nombre = u.nombre_artista || u.nombre_real || 'Usuario';
            const inicial = String(nombre).trim().charAt(0).toUpperCase() || 'U';
            const fila = document.createElement('div');
            fila.className = 'comcons-jurado-item';
            fila.dataset.usuarioId = String(u.id);
            const avatarHtml = u.foto_perfil
                ? `<img src="${escapeHtml(imgUrl(u.foto_perfil, 80))}" alt="" loading="lazy" decoding="async">`
                : `<span>${escapeHtml(inicial)}</span>`;
            fila.innerHTML = `
                <span class="comcons-jurado-avatar">${avatarHtml}</span>
                <span class="comcons-jurado-info">
                    <strong>${escapeHtml(nombre)}</strong>
                    <span>${escapeHtml(u.email || '')}</span>
                </span>
                <span class="comcons-jurado-control">
                    <span class="comcons-jurado-estado">${u.es_jurado ? 'Habilitado' : 'Deshabilitado'}</span>
                    <button type="button" class="comcons-jurado-switch" role="switch" aria-checked="${u.es_jurado ? 'true' : 'false'}" aria-label="Habilitar como jurado a ${escapeHtml(nombre)}"><span class="comcons-jurado-switch-knob"></span></button>
                </span>`;
            const boton = fila.querySelector('.comcons-jurado-switch');
            const estadoTexto = fila.querySelector('.comcons-jurado-estado');
            boton.addEventListener('click', async () => {
                const actual = boton.getAttribute('aria-checked') === 'true';
                const nuevo = !actual;
                boton.disabled = true;
                try {
                    const res = await apiRequest(`/api/admin/jurados/${u.id}`, {
                        method: 'PUT',
                        body: JSON.stringify({ es_jurado: nuevo })
                    });
                    boton.setAttribute('aria-checked', nuevo ? 'true' : 'false');
                    estadoTexto.textContent = nuevo ? 'Habilitado' : 'Deshabilitado';
                    if (nuevo !== actual) {
                        juradosHabilitados = Math.max(0, juradosHabilitados + (nuevo ? 1 : -1));
                        actualizarResumenJurados();
                    }
                    showSuccess((res && res.message) || (nuevo ? 'Usuario habilitado como jurado.' : 'Usuario deshabilitado como jurado.'));
                } catch (e) {
                    showError(mensajeError(e, 'No se pudo actualizar el jurado.'));
                } finally {
                    boton.disabled = false;
                }
            });
            listaJurados.appendChild(fila);
        });
    };

    const cargarUsuariosJurado = async (buscar) => {
        const seq = ++juradosSeq;
        juradosCargando = true;
        if (listaJurados) listaJurados.innerHTML = '<div class="comcons-jurados-vacio">Cargando usuarios…</div>';
        try {
            const q = String(buscar || '').trim();
            const res = await apiRequest('/api/admin/jurados' + (q ? '?buscar=' + encodeURIComponent(q) : ''));
            if (seq !== juradosSeq) return;
            if (!res || res.success === false) {
                throw new Error(((res && res.error) || 'No se pudo cargar la lista de usuarios.') + (res && res.detalle ? ' (' + res.detalle + ')' : ''));
            }
            juradosCargando = false;
            juradosCargadosOk = true;
            juradosTotal = Number(res && res.total) || 0;
            juradosHabilitados = Number(res && res.jurados) || 0;
            actualizarResumenJurados();
            pintarUsuariosJurado((res && res.usuarios) || []);
        } catch (e) {
            if (seq !== juradosSeq) return;
            juradosCargando = false;
            juradosCargadosOk = false;
            if (resumenJurados) resumenJurados.textContent = 'No se pudo cargar la lista de usuarios.';
            if (listaJurados) {
                listaJurados.innerHTML = `<div class="comcons-jurados-vacio">${escapeHtml(mensajeError(e, 'No se pudieron cargar los usuarios.'))}<button type="button" class="comcons-jurados-reintentar">Reintentar</button></div>`;
                const btnReintentar = listaJurados.querySelector('.comcons-jurados-reintentar');
                if (btnReintentar) {
                    btnReintentar.addEventListener('click', () => cargarUsuariosJurado(inputBuscarJurado ? inputBuscarJurado.value : ''));
                }
            }
        }
    };
    const btnVarsBases = form.querySelector('[data-bases-vars-toggle]');
    if (btnVarsBases) {
        btnVarsBases.addEventListener('click', () => {
            const abrir = btnVarsBases.getAttribute('aria-expanded') !== 'true';
            btnVarsBases.setAttribute('aria-expanded', abrir ? 'true' : 'false');
            const panelVars = form.querySelector('#comcons-bases-vars');
            if (panelVars) panelVars.hidden = !abrir;
        });
    }

    // ============================================
    // MÉTODOS DE COBRO (mismo flujo que Monetización del perfil)
    // ============================================
    const bancosCobro = BANCOS_VE.filter((b) => !!b.codigo);
    const simplesCobro = [
        { id: 'binance', nombre: 'Binance', corto: 'BNB', color: '#b58c00' },
        { id: 'paypal', nombre: 'PayPal', corto: 'PP', color: '#003087' }
    ];
    const metodosCobro = [];
    if (config.pago_movil_banco || config.pago_movil_telefono || config.pago_movil_rif || config.pago_movil_titular) {
        metodosCobro.push({
            tipo: 'pago_movil', banco: config.pago_movil_banco || '', telefono: config.pago_movil_telefono || '',
            rif: config.pago_movil_rif || '', titular: config.pago_movil_titular || ''
        });
    }
    if (config.transferencia_banco || config.transferencia_cuenta || config.transferencia_titular || config.transferencia_rif) {
        metodosCobro.push({
            tipo: 'transferencia', banco: config.transferencia_banco || '', cuenta: config.transferencia_cuenta || '',
            titular: config.transferencia_titular || '', rif: config.transferencia_rif || ''
        });
    }
    if (config.binance_id || config.binance_usdt_red) {
        metodosCobro.push({ tipo: 'binance', id: config.binance_id || '', red: config.binance_usdt_red || '' });
    }
    if (config.paypal_correo || config.paypal_enlace) {
        metodosCobro.push({ tipo: 'paypal', correo: config.paypal_correo || '', enlace: config.paypal_enlace || '' });
    }

    const selectTrigger = form.querySelector('#comcons-cobro-trigger');
    const selectDropdown = form.querySelector('#comcons-cobro-dropdown');
    const panel = form.querySelector('#comcons-cobro-panel');
    const lista = form.querySelector('#comcons-cobro-lista');

    const buscarBanco = (nombre) => bancosCobro.find((b) => b.nombre === nombre) ||
        BANCOS_VE.find((b) => b.nombre === nombre) || null;
    const tituloCobro = (m) => {
        if (m.tipo === 'pago_movil') return (m.banco || 'Banco') + ' · Pago Móvil';
        if (m.tipo === 'transferencia') return (m.banco || 'Banco') + ' · Transferencia';
        if (m.tipo === 'binance') return 'Binance';
        return 'PayPal';
    };
    const resumenCobro = (m) => {
        const partes = [];
        if (m.tipo === 'pago_movil') {
            if (m.telefono) partes.push(m.telefono);
            if (m.rif) partes.push(m.rif);
            if (m.titular) partes.push(m.titular);
        } else if (m.tipo === 'transferencia') {
            if (m.cuenta) partes.push(m.cuenta);
            if (m.titular) partes.push(m.titular);
            if (m.rif) partes.push(m.rif);
        } else if (m.tipo === 'binance') {
            if (m.id) partes.push(m.id);
            if (m.red) partes.push(m.red);
        } else {
            if (m.correo) partes.push(m.correo);
            if (m.enlace) partes.push(m.enlace);
        }
        return partes.join(' · ');
    };
    const badgeCobro = (m) => {
        if (m.tipo === 'pago_movil' || m.tipo === 'transferencia') {
            const b = buscarBanco(m.banco);
            return b ? { corto: b.corto, color: b.color, logo: b.codigo } : { corto: '?', color: '#777', logo: '' };
        }
        if (m.tipo === 'binance') return { corto: 'BNB', color: '#b58c00', logo: 'binance' };
        return { corto: 'PP', color: '#003087', logo: 'paypal' };
    };
    const pintarLogo = (caja, def) => {
        caja.textContent = def.corto;
        if (!def.logo) return;
        const img = document.createElement('img');
        img.className = 'comcons-cobro-logo';
        img.alt = '';
        img.addEventListener('load', () => {
            caja.textContent = '';
            caja.classList.add('con-logo');
            caja.appendChild(img);
        });
        img.addEventListener('error', () => {
            caja.classList.remove('con-logo');
            caja.textContent = def.corto;
        });
        img.src = 'iconos/pagos/' + def.logo + '.png';
    };
    const cerrarPanel = () => {
        if (!panel) return;
        panel.hidden = true;
        panel.innerHTML = '';
    };
    const cerrarDropdown = () => {
        if (selectDropdown) selectDropdown.classList.remove('open');
        if (selectTrigger) selectTrigger.setAttribute('aria-expanded', 'false');
    };
    const pintarListaCobro = () => {
        if (!lista) return;
        lista.innerHTML = '';
        if (!metodosCobro.length) {
            lista.innerHTML = '<div class="comcons-cobro-vacio">Aún no has añadido métodos de cobro.</div>';
            return;
        }
        metodosCobro.forEach((m, idx) => {
            const def = badgeCobro(m);
            const item = document.createElement('div');
            item.className = 'comcons-cobro-item';
            item.innerHTML = `
                <span class="comcons-cobro-badge" style="--cobro-color:${def.color}"><span class="comcons-cobro-siglas"></span></span>
                <span class="comcons-cobro-info"><strong>${escapeHtml(tituloCobro(m))}</strong><span>${escapeHtml(resumenCobro(m))}</span></span>
                <button type="button" class="comcons-cobro-quitar" aria-label="Quitar ${escapeHtml(tituloCobro(m))}">×</button>`;
            const caja = item.querySelector('.comcons-cobro-badge');
            pintarLogo(caja, def);
            item.querySelector('.comcons-cobro-quitar').addEventListener('click', () => {
                metodosCobro.splice(idx, 1);
                pintarListaCobro();
            });
            lista.appendChild(item);
        });
    };
    const yaTieneTipo = (tipo) => metodosCobro.some((m) => m.tipo === tipo);
    const abrirFormularioCobro = (def, tipo) => {
        if (!panel) return;
        const nombreBanco = def.nombre;
        let campos = [];
        if (tipo === 'pago_movil') {
            campos = [
                { clave: 'telefono', etiqueta: 'Teléfono', placeholder: '0412 123 4567', max: 30 },
                { clave: 'rif', etiqueta: 'RIF / Cédula', placeholder: 'J-12345678 / V-12345678', max: 30 },
                { clave: 'titular', etiqueta: 'Titular', placeholder: 'Nombre y apellido', max: 150 }
            ];
        } else if (tipo === 'transferencia') {
            campos = [
                { clave: 'cuenta', etiqueta: 'Número de cuenta', placeholder: '0102 0000 0000 0000 0000', max: 60 },
                { clave: 'titular', etiqueta: 'Titular', placeholder: 'Nombre y apellido', max: 150 },
                { clave: 'rif', etiqueta: 'RIF / Cédula (opcional)', placeholder: 'J-12345678', max: 30 }
            ];
        } else if (def.id === 'binance') {
            campos = [
                { clave: 'id', etiqueta: 'Correo o ID de Binance', placeholder: 'correo@ejemplo.com', max: 100 },
                { clave: 'red', etiqueta: 'Red USDT', placeholder: 'TRC20 / BEP20', max: 50 }
            ];
        } else {
            campos = [
                { clave: 'correo', etiqueta: 'Correo de PayPal', placeholder: 'correo@ejemplo.com', max: 150 },
                { clave: 'enlace', etiqueta: 'Enlace de pago (opcional)', placeholder: 'https://paypal.me/...', max: 500 }
            ];
        }
        const claveTipo = tipo || def.id;
        if (yaTieneTipo(claveTipo)) {
            const nombres = { pago_movil: 'Pago Móvil', transferencia: 'Transferencia', binance: 'Binance', paypal: 'PayPal' };
            panel.hidden = false;
            panel.innerHTML = `<p class="comcons-cobro-pregunta">Ya tienes configurado <strong>${nombres[claveTipo] || claveTipo}</strong>.</p>
                <div class="comcons-cobro-acciones"><button type="button" class="comcons-cobro-cancelar">Entendido</button></div>`;
            panel.querySelector('.comcons-cobro-cancelar').addEventListener('click', cerrarPanel);
            return;
        }
        const titulo = tipo === 'pago_movil' ? nombreBanco + ' · Pago Móvil'
            : tipo === 'transferencia' ? nombreBanco + ' · Transferencia bancaria' : def.nombre;
        panel.hidden = false;
        panel.innerHTML = `<p class="comcons-cobro-pregunta">${escapeHtml(titulo)}</p>
            <div class="comcons-cobro-formulario">
                ${campos.map((c) => `<label>${escapeHtml(c.etiqueta)}<input type="text" data-campo="${escapeHtml(c.clave)}" placeholder="${escapeHtml(c.placeholder)}" maxlength="${Number(c.max)}"></label>`).join('')}
            </div>
            <div class="comcons-cobro-acciones"><button type="button" class="comcons-cobro-add">Añadir</button><button type="button" class="comcons-cobro-cancelar">Cancelar</button></div>`;
        panel.querySelector('.comcons-cobro-cancelar').addEventListener('click', cerrarPanel);
        panel.querySelector('.comcons-cobro-add').addEventListener('click', () => {
            const datos = {};
            panel.querySelectorAll('input[data-campo]').forEach((el) => {
                const input = /** @type {HTMLInputElement} */ (el);
                const valor = input.value.trim();
                if (valor) datos[input.dataset.campo || ''] = valor;
            });
            const tipoEntrada = tipo || def.id;
            if (tipoEntrada === 'pago_movil') {
                if (!datos.telefono) { alertaValidacionPago('Ingresa el teléfono de Pago Móvil.', 'error'); return; }
                metodosCobro.push({ tipo: 'pago_movil', banco: nombreBanco, telefono: datos.telefono, rif: datos.rif || '', titular: datos.titular || '' });
            } else if (tipoEntrada === 'transferencia') {
                if (!datos.cuenta) { alertaValidacionPago('Ingresa el número de cuenta.', 'error'); return; }
                metodosCobro.push({ tipo: 'transferencia', banco: nombreBanco, cuenta: datos.cuenta, titular: datos.titular || '', rif: datos.rif || '' });
            } else if (tipoEntrada === 'binance') {
                if (!datos.id) { alertaValidacionPago('Ingresa el correo o ID de Binance.', 'error'); return; }
                metodosCobro.push({ tipo: 'binance', id: datos.id, red: datos.red || '' });
            } else if (tipoEntrada === 'paypal') {
                if (!datos.correo || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(datos.correo)) { alertaValidacionPago('Ingresa un correo de PayPal válido.', 'error'); return; }
                metodosCobro.push({ tipo: 'paypal', correo: datos.correo, enlace: datos.enlace || '' });
            }
            pintarListaCobro();
            cerrarPanel();
        });
    };
    const preguntarTipoBancoCobro = (banco) => {
        if (!panel) return;
        panel.hidden = false;
        panel.innerHTML = `<p class="comcons-cobro-pregunta">¿Cómo quieres cobrar por <strong>${escapeHtml(banco.nombre)}</strong>?</p>
            <div class="comcons-cobro-acciones">
                <button type="button" class="comcons-cobro-opcion" data-tipo="pago_movil">Pago Móvil</button>
                <button type="button" class="comcons-cobro-opcion" data-tipo="transferencia">Transferencia bancaria</button>
                <button type="button" class="comcons-cobro-cancelar">Cancelar</button>
            </div>`;
        panel.querySelectorAll('.comcons-cobro-opcion').forEach((b) => {
            b.addEventListener('click', () => abrirFormularioCobro(banco, b.getAttribute('data-tipo') || ''));
        });
        panel.querySelector('.comcons-cobro-cancelar').addEventListener('click', cerrarPanel);
    };
    const pintarSelectCobro = () => {
        if (!selectDropdown) return;
        selectDropdown.innerHTML = '';
        const opciones = [
            ...bancosCobro.map((b) => ({ ...b, id: b.codigo, familia: 'banco' })),
            ...simplesCobro.map((s) => ({ ...s, familia: 'simple' }))
        ];
        opciones.forEach((m) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'comcons-cobro-opcion-select';
            b.setAttribute('role', 'option');
            const icono = document.createElement('span');
            icono.className = 'comcons-cobro-badge opcion';
            icono.style.setProperty('--cobro-color', m.color);
            pintarLogo(icono, { corto: m.corto, color: m.color, logo: m.codigo || m.id });
            const nombre = document.createElement('span');
            nombre.className = 'comcons-cobro-opcion-nombre';
            nombre.textContent = m.nombre;
            b.appendChild(icono);
            b.appendChild(nombre);
            b.addEventListener('click', () => {
                cerrarDropdown();
                if (m.familia === 'banco') preguntarTipoBancoCobro(m);
                else abrirFormularioCobro(m, '');
            });
            selectDropdown.appendChild(b);
        });
    };
    if (selectTrigger && selectDropdown) {
        selectTrigger.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const abrir = !selectDropdown.classList.contains('open');
            if (abrir) cerrarPanel();
            selectDropdown.classList.toggle('open', abrir);
            selectTrigger.setAttribute('aria-expanded', abrir ? 'true' : 'false');
        });
    }
    if (cont._cobroAbort) cont._cobroAbort.abort();
    const ac = new AbortController();
    cont._cobroAbort = ac;
    document.addEventListener('click', (ev) => {
        const t = ev.target;
        if (!selectDropdown || !selectTrigger) return;
        if (!selectDropdown.contains(t) && !selectTrigger.contains(t)) cerrarDropdown();
    }, { signal: ac.signal });
    pintarSelectCobro();
    pintarListaCobro();
    if (inputBuscarJurado) {
        inputBuscarJurado.addEventListener('input', () => {
            if (juradosTimer) clearTimeout(juradosTimer);
            juradosTimer = setTimeout(() => {
                juradosTimer = null;
                juradosIniciados = true;
                cargarUsuariosJurado(inputBuscarJurado.value || '');
            }, 280);
        });
    }
    juradosIniciados = true;
    cargarUsuariosJurado('');

    // ============================================
    // GUARDADO POR SECCIÓN
    // ============================================
    const guardarConfigSeccion = async (seccion, btn) => {
        const payload = {};
        if (seccion === 'bases') {
            payload.bases_concurso = form.querySelector('[name="bases_concurso"]').value;
        } else {
            payload.pago_movil_banco = '';
            payload.pago_movil_telefono = '';
            payload.pago_movil_rif = '';
            payload.pago_movil_titular = '';
            payload.transferencia_banco = '';
            payload.transferencia_cuenta = '';
            payload.transferencia_titular = '';
            payload.transferencia_rif = '';
            payload.binance_id = '';
            payload.binance_usdt_red = '';
            payload.paypal_correo = '';
            payload.paypal_enlace = '';
            metodosCobro.forEach((m) => {
                if (m.tipo === 'pago_movil') {
                    payload.pago_movil_banco = m.banco || '';
                    payload.pago_movil_telefono = m.telefono || '';
                    payload.pago_movil_rif = m.rif || '';
                    payload.pago_movil_titular = m.titular || '';
                } else if (m.tipo === 'transferencia') {
                    payload.transferencia_banco = m.banco || '';
                    payload.transferencia_cuenta = m.cuenta || '';
                    payload.transferencia_titular = m.titular || '';
                    payload.transferencia_rif = m.rif || '';
                } else if (m.tipo === 'binance') {
                    payload.binance_id = m.id || '';
                    payload.binance_usdt_red = m.red || '';
                } else if (m.tipo === 'paypal') {
                    payload.paypal_correo = m.correo || '';
                    payload.paypal_enlace = m.enlace || '';
                }
            });
            const tasaVal = form.querySelector('[name="tasa_ves_por_usd"]').value.trim();
            payload.tasa_ves_por_usd = tasaVal === '' ? null : Number(tasaVal);
            if (payload.tasa_ves_por_usd !== null && (!Number.isFinite(payload.tasa_ves_por_usd) || payload.tasa_ves_por_usd <= 0)) {
                alertaValidacionPago('Tasa de cambio inválida.', 'error');
                return;
            }
        }
        const textoBoton = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Guardando…';
        try {
            await apiRequest('/api/admin/configuracion-pagos', { method: 'PUT', body: JSON.stringify(payload) });
            btn.disabled = false;
            btn.textContent = textoBoton;
            showSuccess(seccion === 'bases' ? 'Bases universales guardadas.' : 'Métodos de cobro guardados.');
        } catch (e) {
            btn.disabled = false;
            btn.textContent = textoBoton;
            showError(mensajeError(e, 'No se pudo guardar la configuración.'));
        }
    };
    form.querySelectorAll('[data-guardar-config]').forEach((btn) => {
        btn.addEventListener('click', () => guardarConfigSeccion(btn.getAttribute('data-guardar-config') || 'metodos', btn));
    });
}

// ============================================
// PASARELA DE PAGO (checkout minimalista por pasos)
// ============================================
const BANCOS_VE = [
    { nombre: 'Banco de Venezuela', corto: 'BDV', color: '#cf142b', codigo: '0102' },
    { nombre: 'Banesco', corto: 'BAN', color: '#004a99', codigo: '0134' },
    { nombre: 'Mercantil', corto: 'MER', color: '#002d62', codigo: '0105' },
    { nombre: 'BBVA Provincial', corto: 'PRO', color: '#004481', codigo: '0108' },
    { nombre: 'Banco Nacional de Crédito', corto: 'BNC', color: '#00a651', codigo: '0191' },
    { nombre: 'Banco Bicentenario', corto: 'BIC', color: '#f58220', codigo: '0175' },
    { nombre: 'Bancamiga', corto: 'AMI', color: '#e4002b', codigo: '0172' },
    { nombre: 'Banplus', corto: 'PLU', color: '#0033a0', codigo: '0174' },
    { nombre: 'Banco del Tesoro', corto: 'TES', color: '#c99700', codigo: '0163' },
    { nombre: 'Sofitasa', corto: 'SOF', color: '#0057a8', codigo: '0137' },
    { nombre: 'BFC Banco Fondo Común', corto: 'BFC', color: '#e30613', codigo: '0151' },
    { nombre: 'Banco Exterior', corto: 'EXT', color: '#00457c', codigo: '0115' },
    { nombre: 'Bancaribe', corto: 'CRI', color: '#d71920', codigo: '0114' },
    { nombre: 'Banco Activo', corto: 'ACT', color: '#00693e', codigo: '0171' },
    { nombre: 'Mi Banco', corto: 'MIB', color: '#005baa', codigo: '0169' },
    { nombre: 'Otro banco', corto: '···', color: '#8a8a8a', codigo: '' }
];

function pagoMovilTieneDatos(m) {
    return !!(m && (m.pago_movil_banco || m.pago_movil_telefono || m.pago_movil_rif || m.pago_movil_titular));
}

function transferenciaTieneDatos(m) {
    return !!(m && (m.transferencia_banco || m.transferencia_cuenta || m.transferencia_titular || m.transferencia_rif));
}

function binanceTieneDatos(m) {
    return !!(m && (m.binance_id || m.binance_usdt_red));
}

function paypalTieneDatos(m) {
    return !!(m && (m.paypal_correo || m.paypal_enlace));
}

function metodoConfigurado(metodo, m) {
    if (metodo === 'pago_movil') return pagoMovilTieneDatos(m);
    if (metodo === 'transferencia') return transferenciaTieneDatos(m);
    if (metodo === 'binance') return binanceTieneDatos(m);
    if (metodo === 'paypal') return paypalTieneDatos(m);
    return false;
}

function iconoMetodoPago(metodo) {
    const trazos = {
        pago_movil: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"></rect><path d="M10.5 18.5h3"></path>',
        transferencia: '<path d="M3 21h18"></path><path d="M5 21V10M19 21V10M9.5 21v-6h5v6"></path><path d="M3 10l9-6 9 6"></path>',
        binance: '<circle cx="12" cy="12" r="9"></circle><path d="M12 7v10"></path><path d="M15 9.5c-.4-1.2-1.5-2-3-2-1.7 0-3 .9-3 2.2 0 1.4 1.2 1.9 3 2.3 1.8.4 3 1 3 2.4 0 1.3-1.3 2.2-3 2.2-1.5 0-2.6-.8-3-2"></path>',
        paypal: '<rect x="3" y="6" width="18" height="13" rx="2.5"></rect><path d="M3 10h18"></path><path d="M7 15h3"></path>'
    };
    return `<svg class="comcons-pago-opcion-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${trazos[metodo] || ''}</svg>`;
}

async function copiarAlPortapapeles(texto) {
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(texto);
            return true;
        }
    } catch (e) { /* fallback abajo */ }
    try {
        const ta = document.createElement('textarea');
        ta.value = texto;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
    } catch (e) {
        return false;
    }
}

function copiarYFeedback(btn) {
    const texto = btn.getAttribute('data-comcons-copy') || '';
    if (!texto) return;
    copiarAlPortapapeles(texto).then((ok) => {
        const span = btn.querySelector('span');
        if (!btn.dataset.labelOriginal && span) btn.dataset.labelOriginal = span.textContent;
        btn.classList.toggle('copiado', !!ok);
        if (span) span.textContent = ok ? '¡Copiado!' : 'No se pudo';
        clearTimeout(btn._copyTimer);
        btn._copyTimer = setTimeout(() => {
            btn.classList.remove('copiado');
            const s2 = btn.querySelector('span');
            if (s2 && btn.dataset.labelOriginal) s2.textContent = btn.dataset.labelOriginal;
        }, 1600);
    });
}

function datoPagoHTML(fila) {
    return `
        <div class="comcons-pago-dato${fila.destacado ? ' destacado' : ''}">
            <span class="comcons-pago-dato-label">${escapeHtml(fila.label)}</span>
            <strong class="comcons-pago-dato-valor">${escapeHtml(fila.valor)}</strong>
            ${fila.sub ? `<small class="comcons-pago-dato-sub">${escapeHtml(fila.sub)}</small>` : ''}
        </div>`;
}

function textoCopiarDatosPago(metodo, filas) {
    const lineas = ['Datos de pago · ' + metodoEtiqueta(metodo)];
    filas.forEach((fila) => {
        // Solo copiamos la etiqueta y su valor principal. La tasa/equivalencia
        // se queda visible en pantalla, pero no se pega para no confundir el
        // monto a pagar en el banco.
        lineas.push(fila.label + ': ' + fila.valor);
    });
    return lineas.join('\n');
}

function normalizarTelefonoLocal(valor) {
    let s = String(valor || '').trim().replace(/[\s\-().]/g, '');
    if (/^58\d{10}$/.test(s)) s = '+' + s;
    return s;
}

function esTelefonoLocalValido(valor) {
    return /^(?:\+58|0)4\d{9}$/.test(normalizarTelefonoLocal(valor));
}

function normalizarNumeroNacional(valor) {
    let d = String(valor || '').replace(/\D/g, '');
    if (d.length > 10 && d.startsWith('58')) d = d.slice(2);
    if (d.length > 10 && d.startsWith('0')) d = d.slice(1);
    return d.slice(0, 10);
}

function formatearNumeroNacional(digitos) {
    const d = String(digitos || '').replace(/\D/g, '').slice(0, 10);
    if (d.length <= 3) return d;
    if (d.length <= 6) return d.slice(0, 3) + ' ' + d.slice(3);
    return d.slice(0, 3) + ' ' + d.slice(3, 6) + ' ' + d.slice(6);
}

function numeroNacionalValido(digitos) {
    return /^4\d{9}$/.test(String(digitos || ''));
}

function esMetodoBancario(metodo) {
    return metodo === 'pago_movil' || metodo === 'transferencia';
}

function sanitizarReferencia(valor, metodo) {
    const s = String(valor || '');
    if (esMetodoBancario(metodo)) return s.replace(/\D/g, '').slice(0, 30);
    return s.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 60);
}

function referenciaValida(valor, metodo) {
    const v = String(valor || '');
    if (esMetodoBancario(metodo)) return /^\d{3,30}$/.test(v);
    return /^[A-Za-z0-9._-]{4,60}$/.test(v);
}

function sanitizarMonto(valor) {
    return String(valor || '').replace(/[^0-9.,]/g, '').slice(0, 20);
}

function montoValido(valor) {
    const v = String(valor || '');
    return /^[0-9.,]{1,20}$/.test(v) && /\d/.test(v);
}

function sanitizarCuenta(valor, metodo) {
    const s = String(valor || '');
    if (metodo === 'paypal') return s.replace(/[^A-Za-z0-9._%+@-]/g, '').slice(0, 150);
    return s.replace(/[^A-Za-z0-9._@-]/g, '').slice(0, 150);
}

function cuentaValida(valor, metodo) {
    const v = String(valor || '');
    if (metodo === 'paypal') return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
    return /^[A-Za-z0-9._@-]{3,150}$/.test(v);
}

function sanitizarNombreBanco(valor) {
    return String(valor || '')
        .replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ\s.'&-]/g, '')
        .replace(/\s{2,}/g, ' ')
        .slice(0, 100);
}

function nombreBancoValido(valor) {
    return /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ\s.'&-]{2,100}$/.test(String(valor || '').trim());
}

function pasosModal(metodo) {
    if (!metodo) return ['metodo', 'pago', 'banco', 'numero', 'referencia', 'monto', 'fecha', 'resumen', 'comprobante'];
    const pasos = ['metodo', 'pago'];
    if (metodo === 'pago_movil') pasos.push('banco', 'numero');
    else if (metodo === 'transferencia') pasos.push('banco');
    else pasos.push('cuenta');
    pasos.push('referencia', 'monto', 'fecha', 'resumen', 'comprobante');
    return pasos;
}

function pasoAnteriorModal(modal) {
    if (!modal) return null;
    const despuesOrigen = modal.metodo === 'pago_movil' ? 'numero' : (modal.metodo === 'transferencia' ? 'banco' : 'cuenta');
    const mapa = {
        pago: 'metodo',
        banco: 'pago',
        numero: 'banco',
        cuenta: 'pago',
        referencia: despuesOrigen,
        monto: 'referencia',
        fecha: 'monto',
        resumen: 'fecha',
        comprobante: 'resumen'
    };
    return mapa[modal.paso] || null;
}

function fechaHoyISO() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function esFechaPagoValida(valor) {
    const v = String(valor || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const d = new Date(v + 'T00:00:00');
    if (isNaN(d.getTime())) return false;
    return v >= '2000-01-01' && v <= fechaHoyISO();
}

function formatearFechaPagoDia(valor) {
    if (!esFechaPagoValida(valor)) return valor || '—';
    const d = new Date(valor + 'T00:00:00');
    return d.getDate() + ' de ' + MESES_COMPLETOS[d.getMonth()] + ' de ' + d.getFullYear();
}

const MESES_PAGO = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

function diasEnMes(ano, mes) {
    return new Date(Number(ano), Number(mes), 0).getDate();
}

function formatearMontoCents(valor, metodo) {
    let d = String(valor || '').replace(/\D/g, '');
    if (!d) return '';
    d = d.slice(0, 14);
    const ent = (d.length > 2 ? d.slice(0, -2) : '0').replace(/^0+(?=\d)/, '');
    const dec = d.length === 1 ? ('0' + d) : d.slice(-2);
    const sepMiles = esMetodoBancario(metodo) ? '.' : ',';
    const sepDec = esMetodoBancario(metodo) ? ',' : '.';
    const entFmt = ent.replace(/\B(?=(\d{3})+(?!\d))/g, sepMiles);
    return entFmt + sepDec + dec;
}

function formatearMontoInput(input, metodo) {
    const digitos = String(input.value || '').replace(/\D/g, '').slice(0, 14);
    const formateado = formatearMontoCents(digitos, metodo);
    if (input.value !== formateado) input.value = formateado;
    try {
        if (document.activeElement === input) input.setSelectionRange(formateado.length, formateado.length);
    } catch (e) { /* noop */ }
    return formateado;
}

function actualizarBotonVolverModal() {
    const btn = document.getElementById('comcons-pago-volver');
    if (!btn) return;
    const mostrar = !!(pagoModal && !pagoModal.procesando && pasoAnteriorModal(pagoModal));
    btn.classList.toggle('hidden', !mostrar);
}

function renderProgresoModal(paso) {
    const modal = pagoModal;
    const ind = document.getElementById('comcons-pago-indicador');
    const bar = document.getElementById('comcons-pago-progreso');
    if (!modal || !ind || !bar) return;
    const pasos = pasosModal(modal.metodo);
    const fill = bar.querySelector('span');
    if (paso === 'exito') {
        ind.textContent = 'Pago enviado';
        if (fill) fill.style.width = '100%';
        actualizarBotonVolverModal();
        return;
    }
    let idx = pasos.indexOf(paso);
    if (idx < 0) idx = 0;
    ind.textContent = 'Paso ' + (idx + 1) + ' de ' + pasos.length;
    if (fill) fill.style.width = Math.round(((idx + 1) / pasos.length) * 100) + '%';
    actualizarBotonVolverModal();
}

function renderModalCargando() {
    const ind = document.getElementById('comcons-pago-indicador');
    const bar = document.getElementById('comcons-pago-progreso');
    const body = document.getElementById('comcons-pago-cuerpo');
    if (ind) ind.textContent = 'Cargando…';
    if (bar) bar.classList.add('hidden');
    const volver = document.getElementById('comcons-pago-volver');
    if (volver) volver.classList.add('hidden');
    if (body) body.innerHTML = '<div class="comcons-pago-cargando"><span class="comcons-pago-spinner" aria-hidden="true"></span><span>Preparando la pasarela…</span></div>';
}

function renderModalError(err) {
    const ind = document.getElementById('comcons-pago-indicador');
    const bar = document.getElementById('comcons-pago-progreso');
    const body = document.getElementById('comcons-pago-cuerpo');
    if (ind) ind.textContent = '';
    if (bar) bar.classList.add('hidden');
    const volver = document.getElementById('comcons-pago-volver');
    if (volver) volver.classList.add('hidden');
    if (!body) return;
    body.innerHTML = `<div class="comcons-pago-error">
        <div class="comcons-pago-error-icono" aria-hidden="true">!</div>
        <h3 class="comcons-pago-titulo">No pudimos abrir el pago</h3>
        <div class="comcons-aviso error">${escapeHtml(mensajeError(err, 'No se pudieron cargar los datos de pago.'))}</div>
        <div class="comcons-pago-footer comcons-pago-footer-doble">
            <button type="button" class="comcons-btn comcons-btn-secundario" data-comcons-modal-cerrar>Cerrar</button>
            <button type="button" class="comcons-btn comcons-btn-primario comcons-pago-btn" data-comcons-modal-reintentar>Reintentar</button>
        </div>
    </div>`;
}

function htmlPasoMetodo() {
    const modal = pagoModal;
    if (!modal) return '';
    const c = modal.comcon || {};
    const m = modal.metodos || {};
    const esPre = !!c.preinscripcion_abierta && !c.inscripcion_abierta;
    const opciones = [
        ['pago_movil', 'Pago Móvil', 'Pago desde tu banco en bolívares'],
        ['transferencia', 'Transferencia bancaria', 'Transferencia a cuenta bancaria'],
        ['binance', 'Binance', 'Pago con USDT'],
        ['paypal', 'PayPal', 'Pago en dólares con PayPal']
    ];
    const filas = opciones.map(([id, label, hint]) => {
        const ok = metodoConfigurado(id, m);
        const sel = modal.metodo === id;
        return `<button type="button" class="comcons-pago-opcion${sel ? ' seleccionada' : ''}" data-comcons-modal-metodo="${id}"${ok ? '' : ' disabled'} aria-pressed="${sel}">
            <span class="comcons-pago-opcion-icono">${iconoMetodoPago(id)}</span>
            <span class="comcons-pago-opcion-texto">
                <strong>${label}</strong>
                <small>${ok ? hint : 'No disponible por ahora'}</small>
            </span>
            <span class="comcons-pago-opcion-check" aria-hidden="true">✓</span>
        </button>`;
    }).join('');
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">${esPre ? 'Preinscripción' : 'Inscripción'}</span>
            <strong class="comcons-pago-precio">${escapeHtml(formatearUSD(c.precio_inscripcion_centavos))}</strong>
        </div>
        <h3 id="comcons-pago-titulo" class="comcons-pago-titulo">¿Cómo quieres pagar?</h3>
        <p class="comcons-pago-sub">Elige el método con el que harás la ${esPre ? 'preinscripción' : 'inscripción'}.</p>
        <div class="comcons-pago-opciones">${filas}</div>
        <div class="comcons-pago-footer">
            <button type="button" class="comcons-btn comcons-btn-primario comcons-pago-btn" data-comcons-modal-continuar-metodo${modal.metodo ? '' : ' disabled'}>Continuar</button>
        </div>`;
}

function montoPagoTexto(modal, incluirBs) {
    if (!modal || !modal.comcon) return '';
    const precioUSD = Number(modal.comcon.precio_inscripcion_centavos || 0) / 100;
    const tasa = Number(modal.tasa || 0);
    if (modal.metodo === 'binance') return precioUSD.toFixed(2) + ' USDT';
    if (modal.metodo === 'paypal') return precioUSD.toFixed(2) + ' USD';
    const montoBs = tasa > 0 ? formatearBolivares(precioUSD * tasa) : null;
    if (incluirBs === false) return montoBs ? montoBs + ' Bs' : formatearUSD(modal.comcon.precio_inscripcion_centavos);
    return montoBs ? formatearUSD(modal.comcon.precio_inscripcion_centavos) + ' (≈ ' + montoBs + ' Bs)' : formatearUSD(modal.comcon.precio_inscripcion_centavos);
}

function filasDatosPago(metodo, c, m, tasa) {
    const precioUSD = Number(c.precio_inscripcion_centavos || 0) / 100;
    const montoBs = tasa > 0 ? formatearBolivares(precioUSD * tasa) : null;
    const tasaFmt = tasa > 0 ? formatearBolivares(tasa) : null;
    const filas = [];
    if (metodo === 'pago_movil') {
        if (!montoBs) return { filas: [], error: 'No se pudo obtener la tasa oficial del dólar para calcular el monto en bolívares. Intenta más tarde o elige otro método.' };
        if (m.pago_movil_titular) filas.push({ label: 'Titular', valor: m.pago_movil_titular });
        if (m.pago_movil_rif) filas.push({ label: 'RIF', valor: m.pago_movil_rif });
        if (m.pago_movil_telefono) filas.push({ label: 'Teléfono', valor: m.pago_movil_telefono });
        if (m.pago_movil_banco) filas.push({ label: 'Banco', valor: m.pago_movil_banco });
        filas.push({ label: 'Monto', valor: montoBs + ' Bs', destacado: true, sub: '1$ = ' + tasaFmt + ' Bs' });
    } else if (metodo === 'transferencia') {
        if (!montoBs) return { filas: [], error: 'No se pudo obtener la tasa oficial del dólar para calcular el monto en bolívares. Intenta más tarde o elige otro método.' };
        if (m.transferencia_titular) filas.push({ label: 'Titular', valor: m.transferencia_titular });
        if (m.transferencia_rif) filas.push({ label: 'RIF', valor: m.transferencia_rif });
        if (m.transferencia_cuenta) filas.push({ label: 'Cuenta', valor: m.transferencia_cuenta });
        if (m.transferencia_banco) filas.push({ label: 'Banco', valor: m.transferencia_banco });
        filas.push({ label: 'Monto', valor: montoBs + ' Bs', destacado: true, sub: '1$ = ' + tasaFmt + ' Bs' });
    } else if (metodo === 'binance') {
        if (m.binance_id) filas.push({ label: 'ID / usuario', valor: m.binance_id });
        if (m.binance_usdt_red) filas.push({ label: 'Red', valor: m.binance_usdt_red });
        filas.push({ label: 'Monto', valor: precioUSD.toFixed(2) + ' USDT', destacado: true });
    } else if (metodo === 'paypal') {
        if (m.paypal_correo) filas.push({ label: 'Correo PayPal', valor: m.paypal_correo });
        if (m.paypal_enlace) filas.push({ label: 'Enlace de pago', valor: m.paypal_enlace });
        filas.push({ label: 'Monto', valor: precioUSD.toFixed(2) + ' USD', destacado: true });
    }
    return { filas, error: null };
}

function htmlPasoPago() {
    const modal = pagoModal;
    if (!modal || !modal.comcon) return '';
    const c = modal.comcon;
    const m = modal.metodos || {};
    const metodo = modal.metodo || 'pago_movil';
    const tasa = Number(modal.tasa || 0);
    const datos = filasDatosPago(metodo, c, m, tasa);
    const esPre = !!c.preinscripcion_abierta && !c.inscripcion_abierta;
    const textoCopia = datos.error ? '' : textoCopiarDatosPago(metodo, datos.filas);
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">${escapeHtml(metodoEtiqueta(metodo))}</span>
            <strong class="comcons-pago-precio">${escapeHtml(formatearUSD(c.precio_inscripcion_centavos))}</strong>
        </div>
        <h3 id="comcons-pago-titulo" class="comcons-pago-titulo">Realiza el pago</h3>
        <p class="comcons-pago-sub">Copia los datos, realiza la transacción en tu banco de preferencia y cuando termines, toca <strong>Ya pagué</strong>.</p>
        ${datos.error
            ? `<div class="comcons-aviso advertencia">${escapeHtml(datos.error)}</div>`
            : `<div class="comcons-pago-datos">${datos.filas.map(datoPagoHTML).join('')}</div>
               <button type="button" class="comcons-pago-copiar-todo" data-comcons-copy="${escapeHtml(textoCopia)}" aria-label="Copiar todos los datos de pago">
                   <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                   <span>Copiar todos los datos</span>
               </button>`}
        ${m.instrucciones ? `<div class="comcons-pago-instrucciones">${textoConSaltos(m.instrucciones)}</div>` : ''}
        <div class="comcons-pago-footer">
            <button type="button" class="comcons-btn comcons-btn-primario comcons-pago-btn" data-comcons-modal-yapague${datos.error ? ' disabled' : ''}>Ya pagué</button>
        </div>`;
}

function bancoOrigenPago() {
    if (!pagoModal) return '';
    if (pagoModal.banco === 'Otro banco') return String(pagoModal.bancoOtro || '').trim();
    return String(pagoModal.banco || '').trim();
}

function htmlPasoBanco() {
    const modal = pagoModal;
    if (!modal) return '';
    const esOtro = modal.banco === 'Otro banco';
    const filas = BANCOS_VE.map((banco) => {
        const sel = modal.banco === banco.nombre;
        const esOtroBanco = banco.nombre === 'Otro banco';
        const tieneLogo = !!banco.codigo && banco.codigo !== '0169';
        return `<button type="button" class="comcons-pago-opcion comcons-pago-banco-opcion${sel ? ' seleccionada' : ''}" data-comcons-modal-banco="${escapeHtml(banco.nombre)}" data-banco-buscar="${escapeHtml((banco.nombre + ' ' + banco.corto + ' ' + banco.codigo).toLowerCase())}" aria-pressed="${sel}">
            <span class="comcons-pago-banco-badge${tieneLogo ? ' con-logo' : ''}" style="--banco-color:${escapeHtml(banco.color)}" aria-hidden="true">
                ${tieneLogo ? `<img class="comcons-pago-banco-logo" src="iconos/pagos/${escapeHtml(banco.codigo)}.png" alt="" loading="lazy" decoding="async">` : ''}
                <span class="comcons-pago-banco-siglas">${escapeHtml(banco.corto)}</span>
            </span>
            <span class="comcons-pago-opcion-texto">
                <strong>${escapeHtml(banco.nombre)}</strong>
                <small>${esOtroBanco ? 'Banco no listado' : 'Código ' + escapeHtml(banco.codigo)}</small>
            </span>
            <span class="comcons-pago-opcion-check" aria-hidden="true">✓</span>
        </button>`;
    }).join('');
    const puedeContinuar = modal.banco && (modal.banco !== 'Otro banco' || nombreBancoValido(modal.bancoOtro));
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">${escapeHtml(metodoEtiqueta(modal.metodo))}</span>
            <span class="comcons-pago-meta-paso">Banco origen</span>
        </div>
        <h3 id="comcons-pago-titulo" class="comcons-pago-titulo">¿Desde qué banco pagaste?</h3>
        <p class="comcons-pago-sub">Busca y selecciona el banco desde el que realizaste la operación.</p>
        <div class="comcons-pago-buscar-wrap">
            <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.2-3.2"></path></svg>
            <input id="comcons-pago-buscar-banco" class="comcons-pago-buscar" type="search" maxlength="60" placeholder="Buscar mi banco…" aria-label="Buscar banco" autocomplete="off">
        </div>
        <div class="comcons-pago-bancos" id="comcons-pago-bancos-lista">${filas}</div>
        <div class="comcons-pago-sin-resultados hidden" id="comcons-pago-bancos-vacio">No encontramos ese banco. Prueba con otro nombre o elige “Otro banco”.</div>
        <div class="comcons-pago-otro${esOtro ? '' : ' hidden'}" id="comcons-pago-banco-otro-caja">
            <label class="comcons-campo">
                <span>Escribe el nombre de tu banco *</span>
                <input type="text" id="comcons-pago-banco-otro" maxlength="100" inputmode="text" placeholder="Ej: Banco Mi Banco" value="${escapeHtml(modal.bancoOtro || '')}" autocomplete="off">
            </label>
        </div>
        <div class="comcons-pago-footer">
            <button type="button" class="comcons-btn comcons-btn-primario comcons-pago-btn" data-comcons-modal-banco-continuar${puedeContinuar ? '' : ' disabled'}>Continuar</button>
        </div>`;
}

function filtrarBancos(termino) {
    const lista = document.getElementById('comcons-pago-bancos-lista');
    if (!lista) return;
    const q = String(termino || '').trim().toLowerCase();
    let visibles = 0;
    lista.querySelectorAll('[data-comcons-modal-banco]').forEach((btn) => {
        const nombre = btn.getAttribute('data-comcons-modal-banco') || '';
        const buscar = btn.getAttribute('data-banco-buscar') || nombre.toLowerCase();
        const coincide = nombre === 'Otro banco' || !q || buscar.includes(q);
        btn.classList.toggle('hidden', !coincide);
        if (coincide) visibles++;
    });
    const vacio = document.getElementById('comcons-pago-bancos-vacio');
    if (vacio) vacio.classList.toggle('hidden', visibles > 0);
}

function htmlPasoNumero() {
    const modal = pagoModal;
    if (!modal) return '';
    const valorInicial = formatearNumeroNacional(modal.telefonoNacional || '');
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">${escapeHtml(metodoEtiqueta(modal.metodo))}</span>
            <span class="comcons-pago-meta-paso">${escapeHtml(bancoOrigenPago() || 'Banco')}</span>
        </div>
        <h3 id="comcons-pago-titulo" class="comcons-pago-titulo">¿Desde qué número pagaste?</h3>
        <p class="comcons-pago-sub">El número con el que hiciste el Pago Móvil.</p>
        <form id="comcons-modal-form-numero" class="comcons-form comcons-pago-form" novalidate>
            <div class="comcons-pago-telefono-campo" id="comcons-pago-telefono-campo">
                <span class="comcons-pago-telefono-prefijo" aria-hidden="true">+58</span>
                <input name="numero" id="comcons-pago-numero" type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="12" placeholder="412 123 4567" value="${escapeHtml(valorInicial)}" aria-label="Número de teléfono desde el que pagaste">
            </div>
            <p class="comcons-pago-telefono-ayuda">Sin el 0 inicial · 10 dígitos</p>
            <div class="comcons-form-msg" role="alert" aria-live="polite"></div>
            <div class="comcons-pago-footer">
                <button type="submit" class="comcons-btn comcons-btn-primario comcons-pago-btn">Continuar</button>
            </div>
        </form>`;
}

function htmlPasoCuenta() {
    const modal = pagoModal;
    if (!modal) return '';
    const esBinance = modal.metodo === 'binance';
    const etiqueta = esBinance ? 'ID o correo de Binance *' : 'Correo de PayPal *';
    const placeholder = esBinance ? 'Tu ID de Binance o correo' : 'correo@ejemplo.com';
    const ayuda = esBinance
        ? 'Escribe solo letras y números, sin espacios (ID o correo de Binance).'
        : 'Escribe el correo de PayPal con el que hiciste el pago.';
    const inputmode = esBinance ? 'email' : 'email';
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">${escapeHtml(metodoEtiqueta(modal.metodo))}</span>
            <strong class="comcons-pago-precio">${escapeHtml(formatearUSD(modal.comcon ? modal.comcon.precio_inscripcion_centavos : 0))}</strong>
        </div>
        <h3 id="comcons-pago-titulo" class="comcons-pago-titulo">¿Desde qué cuenta pagaste?</h3>
        <p class="comcons-pago-sub">${ayuda}</p>
        <form id="comcons-modal-form-cuenta" class="comcons-form comcons-pago-form" novalidate>
            <div class="comcons-pago-campo" id="comcons-pago-cuenta-campo">
                <input name="cuenta" id="comcons-pago-cuenta" type="text" inputmode="${inputmode}" autocomplete="off" maxlength="150" placeholder="${placeholder}" value="${escapeHtml(modal.cuenta || '')}" aria-label="${etiqueta}">
            </div>
            <p class="comcons-pago-telefono-ayuda">${esBinance ? 'Sin espacios ni caracteres especiales.' : 'Debe ser un correo válido.'}</p>
            <div class="comcons-form-msg" role="alert" aria-live="polite"></div>
            <div class="comcons-pago-footer">
                <button type="submit" class="comcons-btn comcons-btn-primario comcons-pago-btn">Continuar</button>
            </div>
        </form>`;
}

function htmlPasoReferencia() {
    const modal = pagoModal;
    if (!modal) return '';
    const bancario = esMetodoBancario(modal.metodo);
    const ayuda = bancario ? 'Solo números · mínimo 3 dígitos.' : 'Solo letras y números, sin espacios.';
    const placeholder = bancario ? 'Ej: 123456789' : 'Ej: 8f3a9c2b';
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">${escapeHtml(metodoEtiqueta(modal.metodo))}</span>
            <span class="comcons-pago-meta-paso">Seguridad</span>
        </div>
        <h3 id="comcons-pago-titulo" class="comcons-pago-titulo">Número de referencia</h3>
        <p class="comcons-pago-sub">Escribe el número de referencia de la transacción.</p>
        <form id="comcons-modal-form-referencia" class="comcons-form comcons-pago-form" novalidate>
            <div class="comcons-pago-campo" id="comcons-pago-referencia-campo">
                <input name="referencia" id="comcons-pago-referencia" type="text" autocomplete="off" maxlength="${bancario ? 30 : 60}" inputmode="${bancario ? 'numeric' : 'text'}" placeholder="${placeholder}" value="${escapeHtml(modal.referenciaDatos || '')}" aria-label="Número de referencia de la transacción">
            </div>
            <p class="comcons-pago-telefono-ayuda">${ayuda}</p>
            <div class="comcons-form-msg" role="alert" aria-live="polite"></div>
            <div class="comcons-pago-footer">
                <button type="submit" class="comcons-btn comcons-btn-primario comcons-pago-btn">Continuar</button>
            </div>
        </form>`;
}

function htmlPasoMonto() {
    const modal = pagoModal;
    if (!modal) return '';
    const montoEsperado = montoPagoTexto(modal, false);
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">${escapeHtml(metodoEtiqueta(modal.metodo))}</span>
            <span class="comcons-pago-meta-paso">Seguridad</span>
        </div>
        <h3 id="comcons-pago-titulo" class="comcons-pago-titulo">Monto exacto pagado</h3>
        <p class="comcons-pago-sub">Escribe el monto exacto que pagaste en la transacción.</p>
        <form id="comcons-modal-form-monto" class="comcons-form comcons-pago-form" novalidate>
            <div class="comcons-pago-campo" id="comcons-pago-monto-campo">
                <input name="monto" id="comcons-pago-monto" type="text" inputmode="numeric" autocomplete="off" maxlength="24" placeholder="Ej: ${escapeHtml(montoEsperado)}" value="${escapeHtml(modal.montoPagado || '')}" aria-label="Monto exacto pagado">
            </div>
            <p class="comcons-pago-telefono-ayuda">Solo números; los últimos 2 dígitos son los decimales.</p>
            <div class="comcons-form-msg" role="alert" aria-live="polite"></div>
            <div class="comcons-pago-footer">
                <button type="submit" class="comcons-btn comcons-btn-primario comcons-pago-btn">Continuar</button>
            </div>
        </form>`;
}

function htmlPasoFecha() {
    const modal = pagoModal;
    if (!modal) return '';
    const fechaValida = esFechaPagoValida(modal.fechaPago);
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">${escapeHtml(metodoEtiqueta(modal.metodo))}</span>
            <span class="comcons-pago-meta-paso">Seguridad</span>
        </div>
        <h3 id="comcons-pago-titulo" class="comcons-pago-titulo">Fecha del pago</h3>
        <p class="comcons-pago-sub">¿En qué fecha realizaste la transacción?</p>
        <form id="comcons-modal-form-fecha" class="comcons-form comcons-pago-form" novalidate>
            <button type="button" class="comcons-pago-fecha-card${fechaValida ? ' con-fecha' : ''}" id="comcons-pago-fecha-campo" data-comcons-fecha-toggle aria-expanded="false" aria-controls="comcons-pago-calendario">
                <span class="comcons-pago-fecha-copy">
                    <span class="comcons-pago-fecha-etiqueta">Fecha de la transacción</span>
                    <strong class="comcons-pago-fecha-valor" id="comcons-pago-fecha-valor">${fechaValida ? escapeHtml(formatearFechaPagoDia(modal.fechaPago)) : 'Selecciona una fecha'}</strong>
                </span>
                <span class="comcons-pago-fecha-icono" aria-hidden="true">
                    <svg xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="16" rx="2.5"></rect><path d="M8 2.5v4M16 2.5v4M3 9.5h18"></path></svg>
                </span>
            </button>
            <div class="comcons-pago-calendario hidden" id="comcons-pago-calendario" role="dialog" aria-label="Calendario para elegir la fecha"></div>
            <p class="comcons-pago-telefono-ayuda">Toca la tarjeta para elegir el día en que hiciste el pago.</p>
            <div class="comcons-form-msg" role="alert" aria-live="polite"></div>
            <div class="comcons-pago-footer">
                <button type="submit" class="comcons-btn comcons-btn-primario comcons-pago-btn">Continuar</button>
            </div>
        </form>`;
}

function renderCalendarioFechaModal(overlay) {
    const modal = pagoModal;
    if (!modal || !overlay) return;
    const panel = overlay.querySelector('#comcons-pago-calendario');
    if (!panel) return;
    const hoyIso = fechaHoyISO();
    const mesActualIso = hoyIso.slice(0, 7);
    let base = modal.fechaCalendarioMes || (esFechaPagoValida(modal.fechaPago) ? modal.fechaPago.slice(0, 7) : mesActualIso);
    if (!/^\d{4}-\d{2}$/.test(base) || base > mesActualIso) base = mesActualIso;
    const ano = Number(base.slice(0, 4));
    const mes = Number(base.slice(5, 7));
    const offset = (new Date(ano, mes - 1, 1).getDay() + 6) % 7;
    const totalDias = new Date(ano, mes, 0).getDate();
    let celdas = '';
    for (let i = 0; i < offset; i++) celdas += '<span class="comcons-cal-dia-vacio" aria-hidden="true"></span>';
    for (let d = 1; d <= totalDias; d++) {
        const iso = base + '-' + String(d).padStart(2, '0');
        const futuro = iso > hoyIso;
        const seleccionado = modal.fechaPago === iso;
        const esHoy = iso === hoyIso;
        celdas += `<button type="button" class="comcons-cal-dia${seleccionado ? ' seleccionado' : ''}${esHoy ? ' hoy' : ''}" data-comcons-cal-dia="${iso}"${futuro ? ' disabled' : ''} aria-label="${d} de ${MESES_COMPLETOS[mes - 1]} de ${ano}"${seleccionado ? ' aria-current="date"' : ''}>${d}</button>`;
    }
    const titulo = MESES_PAGO[mes - 1] + ' ' + ano;
    panel.innerHTML = `
        <div class="comcons-cal-top">
            <button type="button" class="comcons-cal-nav" data-comcons-cal-mes="-1" aria-label="Mes anterior">‹</button>
            <strong class="comcons-cal-titulo">${titulo}</strong>
            <button type="button" class="comcons-cal-nav" data-comcons-cal-mes="1" aria-label="Mes siguiente"${base >= mesActualIso ? ' disabled' : ''}>›</button>
        </div>
        <div class="comcons-cal-semana" aria-hidden="true"><span>L</span><span>M</span><span>M</span><span>J</span><span>V</span><span>S</span><span>D</span></div>
        <div class="comcons-cal-dias">${celdas}</div>
        <div class="comcons-cal-pie">
            <button type="button" class="comcons-cal-hoy" data-comcons-cal-hoy>Hoy</button>
            <button type="button" class="comcons-cal-cerrar" data-comcons-cal-cerrar>Cerrar</button>
        </div>`;
    modal.fechaCalendarioMes = base;
    panel.classList.remove('hidden');
    const trigger = overlay.querySelector('[data-comcons-fecha-toggle]');
    if (trigger) trigger.setAttribute('aria-expanded', 'true');
}

function cerrarCalendarioFechaModal(overlay) {
    if (!overlay) return;
    const panel = overlay.querySelector('#comcons-pago-calendario');
    if (panel) panel.classList.add('hidden');
    const trigger = overlay.querySelector('[data-comcons-fecha-toggle]');
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
}

function actualizarFechaCardModal(overlay) {
    if (!overlay || !pagoModal) return;
    const card = overlay.querySelector('#comcons-pago-fecha-campo');
    const valor = overlay.querySelector('#comcons-pago-fecha-valor');
    const valida = esFechaPagoValida(pagoModal.fechaPago);
    if (card) card.classList.toggle('con-fecha', valida);
    if (valor) valor.textContent = valida ? formatearFechaPagoDia(pagoModal.fechaPago) : 'Selecciona una fecha';
}

function iconoResumenPago(tipo) {
    const trazos = {
        banco: '<path d="M3 21h18"></path><path d="M5 21V10M19 21V10M9.5 21v-6h5v6"></path><path d="M3 10l9-6 9 6"></path>',
        telefono: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"></rect><path d="M10.5 18.5h3"></path>',
        cuenta: '<rect x="3" y="6" width="18" height="13" rx="2.5"></rect><path d="M3 10h18"></path><path d="M7 15h3"></path>',
        referencia: '<path d="M9 3 7 21M17 3l-2 18M4 8h16M3 16h16"></path>',
        monto: '<circle cx="12" cy="12" r="9"></circle><path d="M12 7v10"></path><path d="M15 9.5c-.4-1.2-1.5-2-3-2-1.7 0-3 .9-3 2.2 0 1.4 1.2 1.9 3 2.3 1.8.4 3 1 3 2.4 0 1.3-1.3 2.2-3 2.2-1.5 0-2.6-.8-3-2"></path>',
        fecha: '<rect x="3" y="4.5" width="18" height="16" rx="2.5"></rect><path d="M8 2.5v4M16 2.5v4M3 9.5h18"></path>'
    };
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${trazos[tipo] || ''}</svg>`;
}

function htmlPasoResumen() {
    const modal = pagoModal;
    if (!modal) return '';
    const filas = [];
    if (modal.banco) filas.push(['banco', 'Banco origen', bancoOrigenPago()]);
    if (modal.telefono) filas.push(['telefono', 'Teléfono origen', modal.telefono]);
    if (modal.cuenta) filas.push(['cuenta', modal.metodo === 'binance' ? 'ID / correo Binance' : 'Correo PayPal', modal.cuenta]);
    filas.push(['referencia', 'Número de referencia', modal.referenciaDatos]);
    filas.push(['monto', 'Monto pagado', modal.montoPagado]);
    filas.push(['fecha', 'Fecha del pago', formatearFechaPagoDia(modal.fechaPago)]);
    const filasHtml = filas.map(([tipo, label, valor]) => `
        <div class="comcons-pago-dato comcons-pago-resumen-item">
            <div class="comcons-pago-resumen-copy">
                <span class="comcons-pago-dato-label">${escapeHtml(label)}</span>
                <strong class="comcons-pago-dato-valor">${escapeHtml(valor || '—')}</strong>
            </div>
            <span class="comcons-pago-check" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
            </span>
        </div>`).join('');
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">Revisión</span>
            <span class="comcons-pago-meta-paso">${escapeHtml(metodoEtiqueta(modal.metodo))}</span>
        </div>
        <h3 id="comcons-pago-titulo" class="comcons-pago-titulo">Revisa tus datos</h3>
        <p class="comcons-pago-sub">Verifica que todo coincida con tu transacción antes de adjuntar el comprobante.</p>
        <div class="comcons-pago-datos comcons-pago-resumen-datos">${filasHtml}</div>
        <div class="comcons-pago-footer">
            <button type="button" class="comcons-btn comcons-btn-primario comcons-pago-btn" data-comcons-modal-resumen-continuar>Continuar</button>
        </div>`;
}

function resumenOrigenPago() {
    const modal = pagoModal;
    if (!modal) return '';
    const partes = [];
    if (modal.banco) partes.push(bancoOrigenPago());
    if (modal.telefono) partes.push(modal.telefono);
    if (modal.cuenta) partes.push(modal.cuenta);
    return partes.filter(Boolean).join(' · ');
}

let basesConcursoKeyHandler = null;
let basesConcursoScrollHandler = null;

function cerrarBasesConcursoModal() {
    const overlay = document.getElementById('comcons-bases-overlay');
    if (overlay) overlay.remove();
    document.body.classList.remove('comcons-bases-modal-abierto');
    if (basesConcursoKeyHandler) {
        document.removeEventListener('keydown', basesConcursoKeyHandler);
        basesConcursoKeyHandler = null;
    }
    basesConcursoScrollHandler = null;
}

function htmlBloquesBases(bloques) {
    let html = '';
    let lista = [];
    const cerrarLista = () => {
        if (!lista.length) return;
        html += '<ul class="comcons-bases-lista">' + lista.map((item) =>
            `<li${/inteligencia artificial|prohibid|descalific/i.test(item) ? ' class="comcons-bases-item-clave"' : ''}>${escapeHtml(item)}</li>`
        ).join('') + '</ul>';
        lista = [];
    };
    (bloques || []).forEach((bl) => {
        if (bl.tipo === 'ul') {
            lista.push(bl.texto);
            return;
        }
        cerrarLista();
        if (bl.tipo === 'subtitulo') {
            html += `<p class="comcons-bases-subtitulo">${escapeHtml(bl.texto)}</p>`;
        } else {
            html += `<p class="comcons-bases-parrafo">${escapeHtml(bl.texto)}</p>`;
        }
    });
    cerrarLista();
    return html;
}

function htmlBasesProfesional(comcon) {
    const raw = String((comcon && comcon.bases) || '').trim();
    const lineas = raw.split(/\r?\n/);
    let version = '';
    let actualizacion = '';
    const contenido = [];
    lineas.forEach((linea) => {
        const l = linea.trim();
        if (!l) return;
        let m = l.match(/^Versión de las bases:\s*(.+)$/i);
        if (m) { version = m[1].trim(); return; }
        m = l.match(/^Última actualización:\s*(.+)$/i);
        if (m) { actualizacion = m[1].trim(); return; }
        if (/^BASES DEL CONCURSO\s*[—–-]\s*CREATIO/i.test(l)) return;
        contenido.push(l);
    });

    const secciones = [];
    const previas = [];
    let actual = null;
    contenido.forEach((linea) => {
        const m = linea.match(/^(\d{1,2})\.\s+(.+)$/);
        if (m) {
            actual = { num: m[1], titulo: m[2].trim(), bloques: [] };
            secciones.push(actual);
            return;
        }
        if (!actual) {
            if (/^[-•*]\s+/.test(linea)) previas.push({ tipo: 'ul', texto: linea.replace(/^[-•*]\s+/, '') });
            else previas.push({ tipo: 'p', texto: linea });
            return;
        }
        if (/^[-•*]\s+/.test(linea)) {
            actual.bloques.push({ tipo: 'ul', texto: linea.replace(/^[-•*]\s+/, '') });
        } else if (linea.endsWith(':') && linea.length < 90) {
            actual.bloques.push({ tipo: 'subtitulo', texto: linea });
        } else {
            actual.bloques.push({ tipo: 'p', texto: linea });
        }
    });

    const palabras = raw.split(/\s+/).filter(Boolean).length;
    const minutos = Math.max(1, Math.round(palabras / 200));
    const tituloConcurso = (comcon && comcon.titulo) ? String(comcon.titulo) : 'Concurso Creatio';
    let actualizacionCorta = actualizacion;
    const mFecha = actualizacion.match(/(\d{1,2})\s+de\s+([a-záéíóú]+)\s+de\s+(\d{4})/i);
    if (mFecha) actualizacionCorta = 'Act. ' + mFecha[1] + ' ' + mFecha[2].slice(0, 3).toLowerCase() + ' ' + mFecha[3];

    let cuerpo = '';
    if (previas.length) cuerpo += `<div class="comcons-bases-intro">${htmlBloquesBases(previas)}</div>`;
    if (secciones.length) {
        cuerpo += secciones.map((sec, idx) => `
            <section class="comcons-bases-seccion" style="--bases-idx:${idx}">
                <div class="comcons-bases-seccion-head">
                    <span class="comcons-bases-seccion-num" aria-hidden="true">${escapeHtml(String(sec.num).padStart(2, '0'))}</span>
                    <h4>${escapeHtml(sec.titulo)}</h4>
                </div>
                <div class="comcons-bases-seccion-cuerpo">${htmlBloquesBases(sec.bloques)}</div>
            </section>`).join('');
    } else {
        cuerpo += `<section class="comcons-bases-seccion"><div class="comcons-bases-seccion-cuerpo">${htmlBloquesBases(contenido.map((l) => /^[-•*]\s+/.test(l) ? { tipo: 'ul', texto: l.replace(/^[-•*]\s+/, '') } : { tipo: 'p', texto: l }))}</div></section>`;
    }

    return `
        <div class="comcons-bases-hero">
            <div class="comcons-bases-hero-top">
                <span class="comcons-bases-sello" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3h8l4 4v14H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"></path><path d="M15 3v4h4"></path><path d="M9 12h6M9 16h6"></path></svg>
                </span>
                <div class="comcons-bases-hero-titulos">
                    <span class="comcons-bases-eyebrow">Documento oficial · Creatio</span>
                    <h3 id="comcons-bases-titulo">Bases del concurso</h3>
                    <p class="comcons-bases-concurso-nombre">${escapeHtml(tituloConcurso)}</p>
                </div>
                <button type="button" class="comcons-bases-sheet-cerrar" data-bases-cerrar aria-label="Cerrar bases">✕</button>
            </div>
            <div class="comcons-bases-meta" aria-label="Datos del documento">
                ${version ? `<span class="comcons-bases-meta-chip">Versión ${escapeHtml(version)}</span>` : ''}
                ${actualizacion ? `<span class="comcons-bases-meta-chip" title="${escapeHtml(actualizacion)}">${escapeHtml(actualizacionCorta)}</span>` : ''}
                ${secciones.length ? `<span class="comcons-bases-meta-chip">${secciones.length} secciones</span>` : ''}
                <span class="comcons-bases-meta-chip">Lectura ${minutos} min</span>
            </div>
            <div class="comcons-bases-progreso" aria-hidden="true"><span id="comcons-bases-progreso-barra"></span></div>
        </div>
        <div class="comcons-bases-sheet-cuerpo" id="comcons-bases-cuerpo">
            ${cuerpo}
            <div class="comcons-bases-doc-pie">
                <span class="comcons-bases-doc-sello" aria-hidden="true">
                    <img src="iconos/Logo-temporal2.svg" alt="" width="18" height="18">
                </span>
                <div>
                    <strong>Creatio</strong>
                    <span>Al participar aceptas estas bases.</span>
                </div>
            </div>
        </div>
        <div class="comcons-bases-sheet-pie">
            <button type="button" class="comcons-btn comcons-btn-primario" data-bases-cerrar>Entendido</button>
        </div>`;
}

function crearOverlayBases() {
    cerrarBasesConcursoModal();
    const overlay = document.createElement('div');
    overlay.id = 'comcons-bases-overlay';
    overlay.className = 'comcons-bases-overlay';
    overlay.innerHTML = `<div class="comcons-bases-sheet comcons-bases-sheet-premium" role="dialog" aria-modal="true" aria-labelledby="comcons-bases-titulo"></div>`;
    document.body.appendChild(overlay);
    document.body.classList.add('comcons-bases-modal-abierto');
    overlay.addEventListener('click', (ev) => {
        if (ev.target === overlay || (ev.target instanceof Element && ev.target.closest('[data-bases-cerrar]'))) {
            cerrarBasesConcursoModal();
        }
    });
    basesConcursoKeyHandler = (ev) => {
        if (ev.key === 'Escape') {
            ev.preventDefault();
            cerrarBasesConcursoModal();
        }
    };
    document.addEventListener('keydown', basesConcursoKeyHandler);
    return overlay;
}

function pintarBasesEnOverlay(overlay, comcon) {
    const sheet = overlay.querySelector('.comcons-bases-sheet');
    if (!sheet) return;
    sheet.innerHTML = htmlBasesProfesional(comcon);
    const cuerpo = sheet.querySelector('.comcons-bases-sheet-cuerpo');
    const barra = sheet.querySelector('#comcons-bases-progreso-barra');
    if (cuerpo && barra) {
        const actualizar = () => {
            const max = cuerpo.scrollHeight - cuerpo.clientHeight;
            const pct = max > 0 ? Math.min(100, Math.max(0, (cuerpo.scrollTop / max) * 100)) : 100;
            barra.style.width = pct + '%';
        };
        cuerpo.addEventListener('scroll', actualizar, { passive: true });
        basesConcursoScrollHandler = actualizar;
        actualizar();
    }
}

function abrirBasesConcursoModal(comcon) {
    const overlay = crearOverlayBases();
    pintarBasesEnOverlay(overlay, comcon);
}

async function abrirBasesPublicasConcurso(id) {
    const overlay = crearOverlayBases();
    const sheet = overlay.querySelector('.comcons-bases-sheet');
    if (sheet) {
        sheet.innerHTML = `
            <div class="comcons-bases-hero">
                <div class="comcons-bases-hero-top">
                    <span class="comcons-bases-sello" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3h8l4 4v14H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"></path><path d="M15 3v4h4"></path><path d="M9 12h6M9 16h6"></path></svg>
                    </span>
                    <div class="comcons-bases-hero-titulos">
                        <span class="comcons-bases-eyebrow">Documento oficial · Creatio</span>
                        <h3 id="comcons-bases-titulo">Bases del concurso</h3>
                    </div>
                    <button type="button" class="comcons-bases-sheet-cerrar" data-bases-cerrar aria-label="Cerrar bases">✕</button>
                </div>
            </div>
            <div class="comcons-bases-sheet-cuerpo comcons-bases-cargando">
                <span class="comcons-bases-spinner" aria-hidden="true"></span>
                <span>Cargando bases del concurso…</span>
            </div>`;
    }
    try {
        const res = await apiRequest('/comcons/' + encodeURIComponent(String(id)), { cache: 'no-store' });
        if (!document.getElementById('comcons-bases-overlay')) return;
        if (!res || !res.success || !res.comcon) throw new Error('No se pudieron cargar las bases.');
        pintarBasesEnOverlay(overlay, res.comcon);
    } catch (e) {
        cerrarBasesConcursoModal();
        showError(mensajeError(e, 'No se pudieron cargar las bases del concurso.'));
    }
}

let agradecimientosKeyHandler = null;
let donacionState = null;
let aporteKeyHandler = null;

function cerrarAgradecimientosConcurso() {
    const overlay = document.getElementById('comcons-agradec-overlay');
    if (overlay) overlay.remove();
    if (!document.getElementById('comcons-bases-overlay')) {
        document.body.classList.remove('comcons-bases-modal-abierto');
    }
    if (agradecimientosKeyHandler) {
        document.removeEventListener('keydown', agradecimientosKeyHandler);
        agradecimientosKeyHandler = null;
    }
}

function avatarDonanteAgradecHTML(d) {
    if (d && d.anonimo) {
        return `<span class="comcons-agradec-avatar comcons-agradec-avatar-anonimo" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.4"></circle><path d="M5 20a7 7 0 0 1 14 0"></path></svg>
        </span>`;
    }
    if (d && d.foto_perfil) {
        return `<span class="comcons-agradec-avatar comcons-agradec-avatar-foto">
            <img src="${escapeHtml(imgUrl(d.foto_perfil, 96))}" alt="" loading="lazy" decoding="async">
        </span>`;
    }
    const inicial = String((d && d.nombre) || '?').trim().charAt(0).toUpperCase() || '?';
    return `<span class="comcons-agradec-avatar comcons-agradec-avatar-inicial" aria-hidden="true"><span>${escapeHtml(inicial)}</span></span>`;
}

function htmlAgradecimientosModal(comcon) {
    const donantes = Array.isArray(comcon && comcon.donantes) ? comcon.donantes : [];
    const total = donantes.reduce((acc, d) => acc + Number(d.monto_centavos || 0), 0);
    const items = donantes.map((d, idx) => `
        <div class="comcons-agradec-item" style="--agra-index:${idx}">
            ${avatarDonanteAgradecHTML(d)}
            <div class="comcons-agradec-texto">
                <strong>${escapeHtml(d.nombre || 'Anónimo')}</strong>
                <span>${d.anonimo ? 'Aporte anónimo al pozo' : 'Aporte al pozo de premios'}</span>
            </div>
            <strong class="comcons-agradec-monto">${escapeHtml(formatearUSD(d.monto_centavos))}</strong>
        </div>`).join('');
    return `
        <div class="comcons-agradec-hero">
            <span class="comcons-agradec-hero-adorno" aria-hidden="true"></span>
            <button type="button" class="comcons-bases-sheet-cerrar" data-agradec-cerrar aria-label="Cerrar agradecimientos">✕</button>
            <span class="comcons-agradec-hero-icono" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7-4.35-9.33-8.1C.9 9.9 2.17 5.6 5.9 4.74c2.02-.46 4 .31 5.26 1.86l.84 1.03.84-1.03c1.26-1.55 3.24-2.32 5.26-1.86 3.73.86 5 5.16 3.23 8.16C19 16.65 12 21 12 21Z"></path></svg>
            </span>
            <span class="comcons-agradec-eyebrow">Con el apoyo de la comunidad</span>
            <h3 id="comcons-agradec-titulo">Agradecimientos</h3>
            <p class="comcons-agradec-concurso">${escapeHtml((comcon && comcon.titulo) || 'Concurso Creatio')}</p>
            <div class="comcons-agradec-stats">
                <div class="comcons-agradec-stat">
                    <span>Aportes verificados</span>
                    <strong>${donantes.length}</strong>
                </div>
                <div class="comcons-agradec-stat comcons-agradec-stat-total">
                    <span>Total sumado al pozo</span>
                    <strong>${escapeHtml(formatearUSD(total))}</strong>
                </div>
            </div>
        </div>
        <div class="comcons-bases-sheet-cuerpo comcons-agradec-cuerpo">
            <p class="comcons-agradec-intro">Gracias a quienes hacen más grande este concurso con su aporte al pozo de premios. Cada aporte verificado se suma al 100 % del premio.</p>
            <div class="comcons-agradec-lista">${items || '<p class="comcons-bases-parrafo">Aún no hay aportes verificados.</p>'}</div>
        </div>
        <div class="comcons-bases-sheet-pie comcons-agradec-pie">
            <button type="button" class="comcons-btn comcons-btn-primario" data-agradec-cerrar>Entendido</button>
        </div>`;
}

async function abrirAgradecimientosConcurso(id) {
    cerrarAgradecimientosConcurso();
    const overlay = document.createElement('div');
    overlay.id = 'comcons-agradec-overlay';
    overlay.className = 'comcons-bases-overlay';
    overlay.innerHTML = `<div class="comcons-bases-sheet comcons-bases-sheet-premium comcons-agradec-sheet" role="dialog" aria-modal="true" aria-labelledby="comcons-agradec-titulo">
        <div class="comcons-bases-sheet-cuerpo comcons-bases-cargando"><span class="comcons-bases-spinner" aria-hidden="true"></span><span>Cargando agradecimientos…</span></div>
    </div>`;
    document.body.appendChild(overlay);
    document.body.classList.add('comcons-bases-modal-abierto');
    const cerrar = () => cerrarAgradecimientosConcurso();
    overlay.addEventListener('click', (ev) => {
        if (ev.target === overlay || (ev.target instanceof Element && ev.target.closest('[data-agradec-cerrar]'))) cerrar();
    });
    agradecimientosKeyHandler = (ev) => {
        if (ev.key === 'Escape' && !document.getElementById('comcons-bases-overlay')) {
            ev.preventDefault();
            cerrar();
        }
    };
    document.addEventListener('keydown', agradecimientosKeyHandler);
    const cacheado = concursosPublicosCache[String(id)];
    if (cacheado && Array.isArray(cacheado.donantes)) {
        const sheet = overlay.querySelector('.comcons-bases-sheet');
        if (sheet) sheet.innerHTML = htmlAgradecimientosModal(cacheado);
        return;
    }
    try {
        const res = await apiRequest('/comcons/' + encodeURIComponent(String(id)), { cache: 'no-store' });
        if (!document.getElementById('comcons-agradec-overlay')) return;
        if (!res || !res.success || !res.concom) {
            throw new Error((res && res.error) ? res.error : 'No se pudieron cargar los agradecimientos.');
        }
        const sheet = overlay.querySelector('.comcons-bases-sheet');
        if (sheet) sheet.innerHTML = htmlAgradecimientosModal(res.comcon);
    } catch (e) {
        cerrar();
        showError(mensajeError(e, 'No se pudieron cargar los agradecimientos.'));
    }
}

function pasosDonacion(metodo) {
    const pasos = ['monto_inicial', 'metodo', 'pago'];
    if (!metodo) return ['monto_inicial', 'metodo', 'pago', 'banco', 'numero', 'referencia', 'monto', 'fecha', 'resumen', 'comprobante'];
    if (metodo === 'pago_movil') pasos.push('banco', 'numero');
    else if (metodo === 'transferencia') pasos.push('banco');
    else pasos.push('cuenta');
    pasos.push('referencia', 'monto', 'fecha', 'resumen', 'comprobante');
    return pasos;
}

function pasoAnteriorDonacion(st) {
    if (!st) return null;
    const despuesOrigen = st.metodo === 'pago_movil' ? 'numero' : (st.metodo === 'transferencia' ? 'banco' : 'cuenta');
    const mapa = {
        metodo: 'monto_inicial',
        pago: 'metodo',
        banco: 'pago',
        numero: 'banco',
        cuenta: 'pago',
        referencia: despuesOrigen,
        monto: 'referencia',
        fecha: 'monto',
        resumen: 'fecha',
        comprobante: 'resumen'
    };
    return mapa[st.paso] || null;
}

function renderProgresoDonacion() {
    const st = donacionState;
    const ind = document.getElementById('comcons-dona-indicador');
    const bar = document.getElementById('comcons-dona-progreso');
    const btn = document.getElementById('comcons-dona-volver');
    if (!st || !ind || !bar) return;
    const pasos = pasosDonacion(st.metodo);
    const fill = bar.querySelector('span');
    if (st.paso === 'exito') {
        ind.textContent = 'Aporte enviado';
        if (fill) fill.style.width = '100%';
        if (btn) btn.classList.add('hidden');
        return;
    }
    let idx = pasos.indexOf(st.paso);
    if (idx < 0) idx = 0;
    ind.textContent = 'Paso ' + (idx + 1) + ' de ' + pasos.length;
    if (fill) fill.style.width = Math.round(((idx + 1) / pasos.length) * 100) + '%';
    const previo = pasoAnteriorDonacion(st);
    if (btn) btn.classList.toggle('hidden', !previo);
}

function renderDonaCargando() {
    const ind = document.getElementById('comcons-dona-indicador');
    const bar = document.getElementById('comcons-dona-progreso');
    const body = document.getElementById('comcons-dona-cuerpo');
    if (ind) ind.textContent = 'Cargando…';
    if (bar) bar.classList.add('hidden');
    const volver = document.getElementById('comcons-dona-volver');
    if (volver) volver.classList.add('hidden');
    if (body) body.innerHTML = '<div class="comcons-pago-cargando"><span class="comcons-pago-spinner" aria-hidden="true"></span><span>Preparando el aporte al pozo…</span></div>';
}

function htmlDonaPasoMontoInicial() {
    const st = donacionState;
    if (!st) return '';
    const valor = st.montoUSD || '5.00';
    const valorNum = Number(String(valor).replace(',', '.'));
    const montos = [1, 5, 10, 20, 50, 100];
    const montoInicial = Number.isFinite(valorNum) && valorNum > 0 ? valorNum : 0;
    return `
        <div class="dona-monto-card">
            <div class="dona-monto-hero">
                <span class="dona-monto-icono" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7-4.35-9.33-8.1C.9 9.9 2.17 5.6 5.9 4.74c2.02-.46 4 .31 5.26 1.86l.84 1.03.84-1.03c1.26-1.55 3.24-2.32 5.26-1.86 3.73.86 5 5.16 3.23 8.16C19 16.65 12 21 12 21Z"></path></svg>
                </span>
                <span class="dona-monto-chip">Aporte al pozo</span>
                <h3 id="comcons-dona-titulo" class="comcons-pago-titulo dona-monto-titulo">¿Cuánto quieres aportar?</h3>
                <p class="comcons-pago-sub dona-monto-sub">Elige el monto en USD. Se suma al 100 % al pozo de premios de <strong>${escapeHtml((st.comcon && st.comcon.titulo) || 'este concurso')}</strong>.</p>
            </div>
            <form id="dona-form-monto-inicial" class="comcons-form comcons-pago-form dona-monto-form" novalidate>
                <div class="dona-monto-caja-grande" id="dona-monto-caja-grande">
                    <span class="dona-monto-simbolo" aria-hidden="true">$</span>
                    <input type="text" id="comcons-dona-monto" name="monto_usd" inputmode="decimal" autocomplete="off" maxlength="10" value="${escapeHtml(valor)}" aria-label="Monto del aporte en dólares">
                    <span class="dona-monto-sufijo" aria-hidden="true">USD</span>
                </div>
                <p class="dona-monto-resumen" id="dona-monto-resumen" aria-live="polite">
                    ${montoInicial > 0 ? `Aportarás <strong>${escapeHtml(formatearUSD(Math.round(montoInicial * 100)))}</strong> al pozo de premios` : 'Elige un monto para continuar'}
                </p>
                <div class="dona-rapidos-grid" role="group" aria-label="Montos sugeridos">
                    ${montos.map((m, i) => `<button type="button" class="dona-rapido-chip${valorNum === m ? ' activo' : ''}" style="--dona-chip-i:${i}" data-dona-monto-rapido="${m}" aria-pressed="${valorNum === m ? 'true' : 'false'}"><span class="dona-rapido-cifra">$${m}</span></button>`).join('')}
                </div>
                <div class="comcons-form-msg" role="alert" aria-live="polite"></div>
                <div class="comcons-pago-footer dona-monto-footer">
                    <button type="submit" class="comcons-btn comcons-btn-primario comcons-pago-btn dona-monto-continuar">
                        <span>Continuar</span>
                        <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"></path><path d="m13 6 6 6-6 6"></path></svg>
                    </button>
                </div>
            </form>
        </div>`;
}

function actualizarResumenMontoDonacion(overlay) {
    const st = donacionState;
    if (!st || !overlay) return;
    const input = overlay.querySelector('#comcons-dona-monto');
    const resumen = overlay.querySelector('#dona-monto-resumen');
    if (!input || !resumen) return;
    const numero = Number(String(input.value || '').replace(',', '.'));
    if (Number.isFinite(numero) && numero >= 1) {
        resumen.innerHTML = 'Aportarás <strong>' + escapeHtml(formatearUSD(Math.round(numero * 100))) + '</strong> al pozo de premios';
    } else {
        resumen.textContent = 'Elige un monto para continuar';
    }
}

function htmlDonaPasoMetodo() {
    const st = donacionState;
    if (!st) return '';
    const m = st.metodos || {};
    const opciones = [
        ['pago_movil', 'Pago Móvil', 'Pago desde tu banco en bolívares'],
        ['transferencia', 'Transferencia bancaria', 'Transferencia a cuenta bancaria'],
        ['binance', 'Binance', 'Pago con USDT'],
        ['paypal', 'PayPal', 'Pago en dólares con PayPal']
    ];
    const filas = opciones.map(([id, label, hint]) => {
        const ok = metodoConfigurado(id, m);
        const sel = st.metodo === id;
        return `<button type="button" class="comcons-pago-opcion${sel ? ' seleccionada' : ''}" data-dona-metodo="${id}"${ok ? '' : ' disabled'} aria-pressed="${sel}">
            <span class="comcons-pago-opcion-icono">${iconoMetodoPago(id)}</span>
            <span class="comcons-pago-opcion-texto">
                <strong>${label}</strong>
                <small>${ok ? hint : 'No disponible por ahora'}</small>
            </span>
            <span class="comcons-pago-opcion-check" aria-hidden="true">✓</span>
        </button>`;
    }).join('');
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">Aporte al pozo</span>
            <strong class="comcons-pago-precio">${escapeHtml(formatearUSD(st.montoCents))}</strong>
        </div>
        <h3 id="comcons-dona-titulo" class="comcons-pago-titulo">¿Cómo quieres pagar?</h3>
        <p class="comcons-pago-sub">Elige el método con el que harás tu aporte al pozo.</p>
        <div class="comcons-pago-opciones">${filas}</div>
        <div class="comcons-pago-footer">
            <button type="button" class="comcons-btn comcons-btn-primario comcons-pago-btn" data-dona-metodo-continuar${st.metodo ? '' : ' disabled'}>Continuar</button>
        </div>`;
}

function montoDonacionTexto(st, incluirBs) {
    if (!st) return '';
    const precioUSD = Number(st.montoCents || 0) / 100;
    const tasa = Number(st.tasa || 0);
    if (st.metodo === 'binance') return precioUSD.toFixed(2) + ' USDT';
    if (st.metodo === 'paypal') return precioUSD.toFixed(2) + ' USD';
    const montoBs = tasa > 0 ? formatearBolivares(precioUSD * tasa) : null;
    if (incluirBs === false) return montoBs ? montoBs + ' Bs' : formatearUSD(st.montoCents);
    return montoBs ? formatearUSD(st.montoCents) + ' (≈ ' + montoBs + ' Bs)' : formatearUSD(st.montoCents);
}

function filasDatosPagoDonacion(metodo, m, montoCents, tasa) {
    const precioUSD = Number(montoCents || 0) / 100;
    const montoBs = tasa > 0 ? formatearBolivares(precioUSD * tasa) : null;
    const tasaFmt = tasa > 0 ? formatearBolivares(tasa) : null;
    const filas = [];
    if (metodo === 'pago_movil') {
        if (!montoBs) return { filas: [], error: 'No se pudo obtener la tasa oficial del dólar para calcular el monto en bolívares. Intenta más tarde o elige otro método.' };
        if (m.pago_movil_titular) filas.push({ label: 'Titular', valor: m.pago_movil_titular });
        if (m.pago_movil_rif) filas.push({ label: 'RIF', valor: m.pago_movil_rif });
        if (m.pago_movil_telefono) filas.push({ label: 'Teléfono', valor: m.pago_movil_telefono });
        if (m.pago_movil_banco) filas.push({ label: 'Banco', valor: m.pago_movil_banco });
        filas.push({ label: 'Monto', valor: montoBs + ' Bs', destacado: true, sub: '1$ = ' + tasaFmt + ' Bs' });
    } else if (metodo === 'transferencia') {
        if (!montoBs) return { filas: [], error: 'No se pudo obtener la tasa oficial del dólar para calcular el monto en bolívares. Intenta más tarde o elige otro método.' };
        if (m.transferencia_titular) filas.push({ label: 'Titular', valor: m.transferencia_titular });
        if (m.transferencia_rif) filas.push({ label: 'RIF', valor: m.transferencia_rif });
        if (m.transferencia_cuenta) filas.push({ label: 'Cuenta', valor: m.transferencia_cuenta });
        if (m.transferencia_banco) filas.push({ label: 'Banco', valor: m.transferencia_banco });
        filas.push({ label: 'Monto', valor: montoBs + ' Bs', destacado: true, sub: '1$ = ' + tasaFmt + ' Bs' });
    } else if (metodo === 'binance') {
        if (m.binance_id) filas.push({ label: 'ID / usuario', valor: m.binance_id });
        if (m.binance_usdt_red) filas.push({ label: 'Red', valor: m.binance_usdt_red });
        filas.push({ label: 'Monto', valor: precioUSD.toFixed(2) + ' USDT', destacado: true });
    } else if (metodo === 'paypal') {
        if (m.paypal_correo) filas.push({ label: 'Correo PayPal', valor: m.paypal_correo });
        if (m.paypal_enlace) filas.push({ label: 'Enlace de pago', valor: m.paypal_enlace });
        filas.push({ label: 'Monto', valor: precioUSD.toFixed(2) + ' USD', destacado: true });
    }
    return { filas, error: null };
}

function htmlDonaPasoPago() {
    const st = donacionState;
    if (!st) return '';
    const m = st.metodos || {};
    const metodo = st.metodo || 'pago_movil';
    const tasa = Number(st.tasa || 0);
    const datos = filasDatosPagoDonacion(metodo, m, st.montoCents, tasa);
    const textoCopia = datos.error ? '' : textoCopiarDatosPago(metodo, datos.filas);
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">${escapeHtml(metodoEtiqueta(metodo))}</span>
            <strong class="comcons-pago-precio">${escapeHtml(montoDonacionTexto(st, true))}</strong>
        </div>
        <h3 id="comcons-dona-titulo" class="comcons-pago-titulo">Realiza tu aporte</h3>
        <p class="comcons-pago-sub">Copia los datos, realiza la transacción en tu banco de preferencia y cuando termines, toca <strong>Ya pagué</strong>.</p>
        ${datos.error
            ? `<div class="comcons-aviso advertencia">${escapeHtml(datos.error)}</div>`
            : `<div class="comcons-pago-datos">${datos.filas.map(datoPagoHTML).join('')}</div>
               <button type="button" class="comcons-pago-copiar-todo" data-comcons-copy="${escapeHtml(textoCopia)}" aria-label="Copiar todos los datos de pago">
                   <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                   <span>Copiar todos los datos</span>
               </button>`}
        ${m.instrucciones ? `<div class="comcons-pago-instrucciones">${textoConSaltos(m.instrucciones)}</div>` : ''}
        <div class="comcons-pago-footer">
            <button type="button" class="comcons-btn comcons-btn-primario comcons-pago-btn" data-dona-yapague${datos.error ? ' disabled' : ''}>Ya pagué</button>
        </div>`;
}

function bancoOrigenDonacion() {
    if (!donacionState) return '';
    if (donacionState.banco === 'Otro banco') return String(donacionState.bancoOtro || '').trim();
    return String(donacionState.banco || '').trim();
}

function htmlDonaPasoBanco() {
    const st = donacionState;
    if (!st) return '';
    const esOtro = st.banco === 'Otro banco';
    const filas = BANCOS_VE.map((banco) => {
        const sel = st.banco === banco.nombre;
        const esOtroBanco = banco.nombre === 'Otro banco';
        const tieneLogo = !!banco.codigo && banco.codigo !== '0169';
        return `<button type="button" class="comcons-pago-opcion comcons-pago-banco-opcion${sel ? ' seleccionada' : ''}" data-dona-banco="${escapeHtml(banco.nombre)}" data-banco-buscar="${escapeHtml((banco.nombre + ' ' + banco.corto + ' ' + banco.codigo).toLowerCase())}" aria-pressed="${sel}">
            <span class="comcons-pago-banco-badge${tieneLogo ? ' con-logo' : ''}" style="--banco-color:${escapeHtml(banco.color)}" aria-hidden="true">
                ${tieneLogo ? `<img class="comcons-pago-banco-logo" src="iconos/pagos/${escapeHtml(banco.codigo)}.png" alt="" loading="lazy" decoding="async">` : ''}
                <span class="comcons-pago-banco-siglas">${escapeHtml(banco.corto)}</span>
            </span>
            <span class="comcons-pago-opcion-texto">
                <strong>${escapeHtml(banco.nombre)}</strong>
                <small>${esOtroBanco ? 'Banco no listado' : 'Código ' + escapeHtml(banco.codigo)}</small>
            </span>
            <span class="comcons-pago-opcion-check" aria-hidden="true">✓</span>
        </button>`;
    }).join('');
    const puedeContinuar = st.banco && (st.banco !== 'Otro banco' || nombreBancoValido(st.bancoOtro));
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">${escapeHtml(metodoEtiqueta(st.metodo))}</span>
            <span class="comcons-pago-meta-paso">Banco origen</span>
        </div>
        <h3 id="comcons-dona-titulo" class="comcons-pago-titulo">¿Desde qué banco pagaste?</h3>
        <p class="comcons-pago-sub">Busca y selecciona el banco desde el que realizaste la operación.</p>
        <div class="comcons-pago-buscar-wrap">
            <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.2-3.2"></path></svg>
            <input id="comcons-dona-buscar-banco" class="comcons-pago-buscar" type="search" maxlength="60" placeholder="Buscar mi banco…" aria-label="Buscar banco" autocomplete="off">
        </div>
        <div class="comcons-pago-bancos" id="comcons-dona-bancos-lista">${filas}</div>
        <div class="comcons-pago-sin-resultados hidden" id="comcons-dona-bancos-vacio">No encontramos ese banco. Prueba con otro nombre o elige “Otro banco”.</div>
        <div class="comcons-pago-otro${esOtro ? '' : ' hidden'}" id="comcons-dona-banco-otro-caja">
            <label class="comcons-campo">
                <span>Escribe el nombre de tu banco *</span>
                <input type="text" id="comcons-dona-banco-otro" maxlength="100" inputmode="text" placeholder="Ej: Banco Mi Banco" value="${escapeHtml(st.bancoOtro || '')}" autocomplete="off">
            </label>
        </div>
        <div class="comcons-pago-footer">
            <button type="button" class="comcons-btn comcons-btn-primario comcons-pago-btn" data-dona-banco-continuar${puedeContinuar ? '' : ' disabled'}>Continuar</button>
        </div>`;
}

function filtrarBancosDonacion(termino) {
    const lista = document.getElementById('comcons-dona-bancos-lista');
    if (!lista) return;
    const q = String(termino || '').trim().toLowerCase();
    let visibles = 0;
    lista.querySelectorAll('[data-dona-banco]').forEach((btn) => {
        const nombre = btn.getAttribute('data-dona-banco') || '';
        const buscar = btn.getAttribute('data-banco-buscar') || nombre.toLowerCase();
        const coincide = nombre === 'Otro banco' || !q || buscar.includes(q);
        btn.classList.toggle('hidden', !coincide);
        if (coincide) visibles++;
    });
    const vacio = document.getElementById('comcons-dona-bancos-vacio');
    if (vacio) vacio.classList.toggle('hidden', visibles > 0);
}

function htmlDonaPasoNumero() {
    const st = donacionState;
    if (!st) return '';
    const valorInicial = formatearNumeroNacional(st.telefonoNacional || '');
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">${escapeHtml(metodoEtiqueta(st.metodo))}</span>
            <span class="comcons-pago-meta-paso">${escapeHtml(bancoOrigenDonacion() || 'Banco')}</span>
        </div>
        <h3 id="comcons-dona-titulo" class="comcons-pago-titulo">¿Desde qué número pagaste?</h3>
        <p class="comcons-pago-sub">El número con el que hiciste el Pago Móvil.</p>
        <form id="dona-form-numero" class="comcons-form comcons-pago-form" novalidate>
            <div class="comcons-pago-telefono-campo" id="comcons-dona-telefono-campo">
                <span class="comcons-pago-telefono-prefijo" aria-hidden="true">+58</span>
                <input name="numero" id="comcons-dona-numero" type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="12" placeholder="412 123 4567" value="${escapeHtml(valorInicial)}" aria-label="Número de teléfono desde el que pagaste">
            </div>
            <p class="comcons-pago-telefono-ayuda">Sin el 0 inicial · 10 dígitos</p>
            <div class="comcons-form-msg" role="alert" aria-live="polite"></div>
            <div class="comcons-pago-footer">
                <button type="submit" class="comcons-btn comcons-btn-primario comcons-pago-btn">Continuar</button>
            </div>
        </form>`;
}

function htmlDonaPasoCuenta() {
    const st = donacionState;
    if (!st) return '';
    const esBinance = st.metodo === 'binance';
    const etiqueta = esBinance ? 'ID o correo de Binance *' : 'Correo de PayPal *';
    const placeholder = esBinance ? 'Tu ID de Binance o correo' : 'correo@ejemplo.com';
    const ayuda = esBinance
        ? 'Escribe solo letras y números, sin espacios (ID o correo de Binance).'
        : 'Escribe el correo de PayPal con el que hiciste el pago.';
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">${escapeHtml(metodoEtiqueta(st.metodo))}</span>
            <strong class="comcons-pago-precio">${escapeHtml(formatearUSD(st.montoCents))}</strong>
        </div>
        <h3 id="comcons-dona-titulo" class="comcons-pago-titulo">¿Desde qué cuenta pagaste?</h3>
        <p class="comcons-pago-sub">${ayuda}</p>
        <form id="dona-form-cuenta" class="comcons-form comcons-pago-form" novalidate>
            <div class="comcons-pago-campo" id="comcons-dona-cuenta-campo">
                <input name="cuenta" id="comcons-dona-cuenta" type="text" inputmode="email" autocomplete="off" maxlength="150" placeholder="${placeholder}" value="${escapeHtml(st.cuenta || '')}" aria-label="${etiqueta}">
            </div>
            <p class="comcons-pago-telefono-ayuda">${esBinance ? 'Sin espacios ni caracteres especiales.' : 'Debe ser un correo válido.'}</p>
            <div class="comcons-form-msg" role="alert" aria-live="polite"></div>
            <div class="comcons-pago-footer">
                <button type="submit" class="comcons-btn comcons-btn-primario comcons-pago-btn">Continuar</button>
            </div>
        </form>`;
}

function htmlDonaPasoReferencia() {
    const st = donacionState;
    if (!st) return '';
    const bancario = esMetodoBancario(st.metodo);
    const ayuda = bancario ? 'Solo números · mínimo 3 dígitos.' : 'Solo letras y números, sin espacios.';
    const placeholder = bancario ? 'Ej: 123456789' : 'Ej: 8f3a9c2b';
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">${escapeHtml(metodoEtiqueta(st.metodo))}</span>
            <span class="comcons-pago-meta-paso">Seguridad</span>
        </div>
        <h3 id="comcons-dona-titulo" class="comcons-pago-titulo">Número de referencia</h3>
        <p class="comcons-pago-sub">Escribe el número de referencia de la transacción.</p>
        <form id="dona-form-referencia" class="comcons-form comcons-pago-form" novalidate>
            <div class="comcons-pago-campo" id="comcons-dona-referencia-campo">
                <input name="referencia" id="comcons-dona-referencia" type="text" autocomplete="off" maxlength="${bancario ? 30 : 60}" inputmode="${bancario ? 'numeric' : 'text'}" placeholder="${placeholder}" value="${escapeHtml(st.referenciaDatos || '')}" aria-label="Número de referencia de la transacción">
            </div>
            <p class="comcons-pago-telefono-ayuda">${ayuda}</p>
            <div class="comcons-form-msg" role="alert" aria-live="polite"></div>
            <div class="comcons-pago-footer">
                <button type="submit" class="comcons-btn comcons-btn-primario comcons-pago-btn">Continuar</button>
            </div>
        </form>`;
}

function htmlDonaPasoMonto() {
    const st = donacionState;
    if (!st) return '';
    const montoEsperado = montoDonacionTexto(st, false);
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">${escapeHtml(metodoEtiqueta(st.metodo))}</span>
            <span class="comcons-pago-meta-paso">Seguridad</span>
        </div>
        <h3 id="comcons-dona-titulo" class="comcons-pago-titulo">Monto exacto pagado</h3>
        <p class="comcons-pago-sub">Escribe el monto exacto que pagaste en la transacción.</p>
        <form id="dona-form-monto" class="comcons-form comcons-pago-form" novalidate>
            <div class="comcons-pago-campo" id="comcons-dona-monto-campo-final">
                <input name="monto" id="comcons-dona-monto-final" type="text" inputmode="numeric" autocomplete="off" maxlength="24" placeholder="Ej: ${escapeHtml(montoEsperado)}" value="${escapeHtml(st.montoPagado || '')}" aria-label="Monto exacto pagado">
            </div>
            <p class="comcons-pago-telefono-ayuda">Solo números; los últimos 2 dígitos son los decimales.</p>
            <div class="comcons-form-msg" role="alert" aria-live="polite"></div>
            <div class="comcons-pago-footer">
                <button type="submit" class="comcons-btn comcons-btn-primario comcons-pago-btn">Continuar</button>
            </div>
        </form>`;
}

function htmlDonaPasoFecha() {
    const st = donacionState;
    if (!st) return '';
    const fechaValida = esFechaPagoValida(st.fechaPago);
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">${escapeHtml(metodoEtiqueta(st.metodo))}</span>
            <span class="comcons-pago-meta-paso">Seguridad</span>
        </div>
        <h3 id="comcons-dona-titulo" class="comcons-pago-titulo">Fecha del aporte</h3>
        <p class="comcons-pago-sub">¿En qué fecha realizaste la transacción?</p>
        <form id="dona-form-fecha" class="comcons-form comcons-pago-form" novalidate>
            <button type="button" class="comcons-pago-fecha-card${fechaValida ? ' con-fecha' : ''}" id="comcons-dona-fecha-campo" data-dona-fecha-toggle aria-expanded="false" aria-controls="comcons-dona-calendario">
                <span class="comcons-pago-fecha-copy">
                    <span class="comcons-pago-fecha-etiqueta">Fecha de la transacción</span>
                    <strong class="comcons-pago-fecha-valor" id="comcons-dona-fecha-valor">${fechaValida ? escapeHtml(formatearFechaPagoDia(st.fechaPago)) : 'Selecciona una fecha'}</strong>
                </span>
                <span class="comcons-pago-fecha-icono" aria-hidden="true">
                    <svg xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="16" rx="2.5"></rect><path d="M8 2.5v4M16 2.5v4M3 9.5h18"></path></svg>
                </span>
            </button>
            <div class="comcons-pago-calendario hidden" id="comcons-dona-calendario" role="dialog" aria-label="Calendario para elegir la fecha"></div>
            <p class="comcons-pago-telefono-ayuda">Toca la tarjeta para elegir el día en que hiciste el aporte.</p>
            <div class="comcons-form-msg" role="alert" aria-live="polite"></div>
            <div class="comcons-pago-footer">
                <button type="submit" class="comcons-btn comcons-btn-primario comcons-pago-btn">Continuar</button>
            </div>
        </form>`;
}

function renderCalendarioFechaDonacion(overlay) {
    const st = donacionState;
    if (!st || !overlay) return;
    const panel = overlay.querySelector('#comcons-dona-calendario');
    if (!panel) return;
    const hoyIso = fechaHoyISO();
    const mesActualIso = hoyIso.slice(0, 7);
    let base = st.fechaCalendarioMes || (esFechaPagoValida(st.fechaPago) ? st.fechaPago.slice(0, 7) : mesActualIso);
    if (!/^\d{4}-\d{2}$/.test(base) || base > mesActualIso) base = mesActualIso;
    const ano = Number(base.slice(0, 4));
    const mes = Number(base.slice(5, 7));
    const offset = (new Date(ano, mes - 1, 1).getDay() + 6) % 7;
    const totalDias = new Date(ano, mes, 0).getDate();
    let celdas = '';
    for (let i = 0; i < offset; i++) celdas += '<span class="comcons-cal-dia-vacio" aria-hidden="true"></span>';
    for (let d = 1; d <= totalDias; d++) {
        const iso = base + '-' + String(d).padStart(2, '0');
        const futuro = iso > hoyIso;
        const seleccionado = st.fechaPago === iso;
        const esHoy = iso === hoyIso;
        celdas += `<button type="button" class="comcons-cal-dia${seleccionado ? ' seleccionado' : ''}${esHoy ? ' hoy' : ''}" data-dona-cal-dia="${iso}"${futuro ? ' disabled' : ''} aria-label="${d} de ${MESES_COMPLETOS[mes - 1]} de ${ano}"${seleccionado ? ' aria-current="date"' : ''}>${d}</button>`;
    }
    const titulo = MESES_PAGO[mes - 1] + ' ' + ano;
    panel.innerHTML = `
        <div class="comcons-cal-top">
            <button type="button" class="comcons-cal-nav" data-dona-cal-mes="-1" aria-label="Mes anterior">‹</button>
            <strong class="comcons-cal-titulo">${titulo}</strong>
            <button type="button" class="comcons-cal-nav" data-dona-cal-mes="1" aria-label="Mes siguiente"${base >= mesActualIso ? ' disabled' : ''}>›</button>
        </div>
        <div class="comcons-cal-semana" aria-hidden="true"><span>L</span><span>M</span><span>M</span><span>J</span><span>V</span><span>S</span><span>D</span></div>
        <div class="comcons-cal-dias">${celdas}</div>
        <div class="comcons-cal-pie">
            <button type="button" class="comcons-cal-hoy" data-dona-cal-hoy>Hoy</button>
            <button type="button" class="comcons-cal-cerrar" data-dona-cal-cerrar>Cerrar</button>
        </div>`;
    st.fechaCalendarioMes = base;
    panel.classList.remove('hidden');
    const trigger = overlay.querySelector('[data-dona-fecha-toggle]');
    if (trigger) trigger.setAttribute('aria-expanded', 'true');
}

function cerrarCalendarioFechaDonacion(overlay) {
    if (!overlay) return;
    const panel = overlay.querySelector('#comcons-dona-calendario');
    if (panel) panel.classList.add('hidden');
    const trigger = overlay.querySelector('[data-dona-fecha-toggle]');
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
}

function actualizarFechaCardDonacion(overlay) {
    if (!overlay || !donacionState) return;
    const card = overlay.querySelector('#comcons-dona-fecha-campo');
    const valor = overlay.querySelector('#comcons-dona-fecha-valor');
    const valida = esFechaPagoValida(donacionState.fechaPago);
    if (card) card.classList.toggle('con-fecha', valida);
    if (valor) valor.textContent = valida ? formatearFechaPagoDia(donacionState.fechaPago) : 'Selecciona una fecha';
}

function htmlDonaPasoResumen() {
    const st = donacionState;
    if (!st) return '';
    const filas = [];
    filas.push(['monto', 'Monto del aporte', formatearUSD(st.montoCents)]);
    if (st.banco) filas.push(['banco', 'Banco origen', bancoOrigenDonacion()]);
    if (st.telefono) filas.push(['telefono', 'Teléfono origen', st.telefono]);
    if (st.cuenta) filas.push(['cuenta', st.metodo === 'binance' ? 'ID / correo Binance' : 'Correo PayPal', st.cuenta]);
    filas.push(['referencia', 'Número de referencia', st.referenciaDatos]);
    filas.push(['monto', 'Monto pagado', st.montoPagado]);
    filas.push(['fecha', 'Fecha del aporte', formatearFechaPagoDia(st.fechaPago)]);
    const filasHtml = filas.map(([tipo, label, valor]) => `
        <div class="comcons-pago-dato comcons-pago-resumen-item">
            <div class="comcons-pago-resumen-copy">
                <span class="comcons-pago-dato-label">${escapeHtml(label)}</span>
                <strong class="comcons-pago-dato-valor">${escapeHtml(valor || '—')}</strong>
            </div>
            <span class="comcons-pago-check" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
            </span>
        </div>`).join('');
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">Revisión</span>
            <span class="comcons-pago-meta-paso">${escapeHtml(metodoEtiqueta(st.metodo))}</span>
        </div>
        <h3 id="comcons-dona-titulo" class="comcons-pago-titulo">Revisa tu aporte</h3>
        <p class="comcons-pago-sub">Verifica que todo coincida con tu transacción antes de adjuntar el comprobante.</p>
        <div class="comcons-pago-datos comcons-pago-resumen-datos">${filasHtml}</div>
        <div class="comcons-pago-footer">
            <button type="button" class="comcons-btn comcons-btn-primario comcons-pago-btn" data-dona-resumen-continuar>Continuar</button>
        </div>`;
}

function htmlDonaPasoComprobante() {
    const st = donacionState;
    if (!st) return '';
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">Último paso</span>
            <span class="comcons-pago-meta-paso">${escapeHtml(metodoEtiqueta(st.metodo))}</span>
        </div>
        <h3 id="comcons-dona-titulo" class="comcons-pago-titulo">Adjunta tu comprobante</h3>
        <p class="comcons-pago-sub">Sube una captura clara del comprobante de tu aporte y toca <strong>Enviar aporte</strong>.</p>
        <form id="dona-form-comprobante" class="comcons-form comcons-pago-form comcons-dona-form-final" novalidate>
            <label class="comcons-pago-archivo" id="comcons-dona-archivo-zona">
                <input type="file" name="comprobante" id="comcons-dona-archivo-input" accept="image/*" required>
                <span class="comcons-pago-archivo-icono" aria-hidden="true">
                    <svg class="comcons-pago-archivo-icono-subir" xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4"></path><path d="m7 9 5-5 5 5"></path><path d="M4 16v2.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V16"></path></svg>
                    <svg class="comcons-pago-archivo-icono-listo" xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
                </span>
                <span class="comcons-pago-archivo-texto">
                    <strong id="comcons-dona-archivo-titulo">Sube tu comprobante de aporte</strong>
                    <small id="comcons-dona-archivo-subtitulo">Toca para seleccionar una imagen</small>
                </span>
                <span class="comcons-pago-archivo-cta" aria-hidden="true">Seleccionar imagen</span>
            </label>
            <div class="comcons-pago-archivo-acciones hidden" id="comcons-dona-archivo-acciones">
                <button type="button" class="comcons-pago-accion-archivo" data-dona-archivo-cambiar>Cambiar imagen</button>
                <button type="button" class="comcons-pago-accion-archivo comcons-pago-accion-quitar" data-dona-archivo-quitar>Quitar imagen</button>
            </div>
            <div class="comcons-bases-acepto comcons-dona-acepto-bases">
                <input type="checkbox" id="comcons-dona-acepto-bases" name="acepto_bases" value="1">
                <label for="comcons-dona-acepto-bases">He leído y acepto las</label>
                <button type="button" class="comcons-bases-link" data-dona-ver-bases>bases del concurso</button>
            </div>
            <label class="comcons-dona-anonimo">
                <input type="checkbox" id="comcons-dona-anonimo" name="anonimo" value="1">
                <span class="comcons-dona-anonimo-texto">
                    <strong>Aparecer como Anónimo</strong>
                    <small>Si lo marcas, en los agradecimientos aparecerá «Anónimo» y el monto. Si no, se mostrará tu nombre.</small>
                </span>
            </label>
            <p class="comcons-pago-nota-discreta">
                <svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="10" rx="2.5"></rect><path d="M8 10V7a4 4 0 0 1 8 0v3"></path></svg>
                <span>JPG, PNG o WEBP · máx. 10 MB · Se sumará al pozo al verificarse</span>
            </p>
            <div class="comcons-pago-footer">
                <button type="submit" class="comcons-btn comcons-btn-primario comcons-pago-btn" id="comcons-dona-enviar">
                    <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>
                    <span>Enviar aporte</span>
                </button>
            </div>
        </form>`;
}

function htmlDonaPasoExito() {
    const st = donacionState;
    if (!st) return '';
    return `
        <div class="comcons-dona-exito">
            <span class="comcons-dona-exito-icono" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
            </span>
            <h3 id="comcons-dona-titulo" class="comcons-pago-titulo">¡Gracias por tu aporte!</h3>
            <p class="comcons-pago-sub">Tu aporte de <strong>${escapeHtml(formatearUSD(st.montoCents))}</strong> fue enviado. Un administrador verificará el comprobante y, cuando se confirme, se sumará al pozo de premios y aparecerá en los agradecimientos.</p>
            <button type="button" class="comcons-btn comcons-btn-primario comcons-pago-btn" data-dona-cerrar>Entendido</button>
        </div>`;
}

function htmlDonaPasoProcesando() {
    return `<div class="comcons-pago-procesando" role="status" aria-live="polite">
        <span class="comcons-pago-procesando-anillo" aria-hidden="true"><span class="comcons-pago-spinner"></span></span>
        <strong>Procesando aporte…</strong>
        <span>Un momento, estamos preparando el siguiente paso.</span>
    </div>`;
}

function renderPasoDonacion() {
    const st = donacionState;
    const body = document.getElementById('comcons-dona-cuerpo');
    if (!st || !body) return;
    renderProgresoDonacion();
    body.classList.toggle('dona-paso-centrado', st.paso === 'monto_inicial');
    if (st.paso === 'monto_inicial') body.innerHTML = htmlDonaPasoMontoInicial();
    else if (st.paso === 'metodo') body.innerHTML = htmlDonaPasoMetodo();
    else if (st.paso === 'pago') body.innerHTML = htmlDonaPasoPago();
    else if (st.paso === 'banco') body.innerHTML = htmlDonaPasoBanco();
    else if (st.paso === 'numero') body.innerHTML = htmlDonaPasoNumero();
    else if (st.paso === 'cuenta') body.innerHTML = htmlDonaPasoCuenta();
    else if (st.paso === 'referencia') body.innerHTML = htmlDonaPasoReferencia();
    else if (st.paso === 'monto') body.innerHTML = htmlDonaPasoMonto();
    else if (st.paso === 'fecha') body.innerHTML = htmlDonaPasoFecha();
    else if (st.paso === 'resumen') body.innerHTML = htmlDonaPasoResumen();
    else if (st.paso === 'comprobante') body.innerHTML = htmlDonaPasoComprobante();
    else if (st.paso === 'exito') body.innerHTML = htmlDonaPasoExito();
    body.scrollTop = 0;
}

function retrocederPasoDonacion() {
    if (!donacionState || donacionState.procesando || donacionState.enviando) return;
    const anterior = pasoAnteriorDonacion(donacionState);
    if (!anterior) return;
    donacionState.paso = anterior;
    renderPasoDonacion();
}

function iniciarProcesandoDonacion() {
    const st = donacionState;
    if (!st || st.procesando) return;
    st.procesando = true;
    const body = document.getElementById('comcons-dona-cuerpo');
    const volver = document.getElementById('comcons-dona-volver');
    if (volver) volver.classList.add('hidden');
    if (body) body.innerHTML = htmlDonaPasoProcesando();
    st.procesoTimer = setTimeout(() => {
        if (!donacionState) return;
        donacionState.procesando = false;
        donacionState.paso = (donacionState.metodo === 'pago_movil' || donacionState.metodo === 'transferencia') ? 'banco' : 'cuenta';
        renderPasoDonacion();
    }, 1600);
}

function cerrarModalAporteConcurso(refrescar) {
    const st = donacionState;
    if (st && st.procesoTimer) clearTimeout(st.procesoTimer);
    if (st && st.previewUrl) { try { URL.revokeObjectURL(st.previewUrl); } catch (e) { /* noop */ } }
    const overlay = document.getElementById('comcons-dona-overlay');
    if (overlay) overlay.remove();
    if (!document.getElementById('comcons-pago-overlay') && !document.getElementById('comcons-bases-overlay')) {
        document.body.classList.remove('comcons-modal-abierto');
    }
    if (aporteKeyHandler) {
        document.removeEventListener('keydown', aporteKeyHandler);
        aporteKeyHandler = null;
    }
    const enviada = !!(st && st.exito);
    donacionState = null;
    if (refrescar || enviada) {
        if (vista === 'lista') renderLista();
        else if (vista === 'detalle' && concursoActualId) renderDetalle(concursoActualId);
    }
}

async function enviarDonacionFinal(form) {
    const st = donacionState;
    if (!st || st.enviando) return;
    const fileInput = form.querySelector('input[name="comprobante"]');
    if (!st.referenciaDatos || st.referenciaDatos.length < 3) {
        alertaValidacionPago('Falta el número de referencia del pago.');
        return;
    }
    if (!st.montoPagado) {
        alertaValidacionPago('Falta el monto exacto pagado.');
        return;
    }
    if (!esFechaPagoValida(st.fechaPago)) {
        alertaValidacionPago('Falta la fecha en que realizaste el pago.');
        return;
    }
    if (!fileInput || !fileInput.files || !fileInput.files[0]) {
        alertaValidacionPago('Debes adjuntar la imagen del comprobante de pago.');
        return;
    }
    const archivo = fileInput.files[0];
    if (archivo.size > 10 * 1024 * 1024) {
        alertaValidacionPago('El comprobante supera el máximo de 10 MB.');
        return;
    }
    if (archivo.type && !archivo.type.startsWith('image/')) {
        alertaValidacionPago('El comprobante debe ser una imagen.');
        return;
    }
    const aceptoBases = form.querySelector('#comcons-dona-acepto-bases');
    if (!aceptoBases || !aceptoBases.checked) {
        const caja = form.querySelector('.comcons-dona-acepto-bases');
        if (caja && typeof caja.scrollIntoView === 'function') caja.scrollIntoView({ behavior: 'smooth', block: 'center' });
        alertaValidacionPago('Debes aceptar las bases del concurso para continuar.');
        return;
    }
    const anonimo = form.querySelector('#comcons-dona-anonimo');
    const fd = new FormData();
    fd.append('metodo', st.metodo);
    fd.append('acepto_bases', '1');
    fd.append('monto_usd', (Number(st.montoCents || 0) / 100).toFixed(2));
    fd.append('referencia', st.referenciaDatos);
    fd.append('monto_recibido', st.montoPagado);
    fd.append('fecha_pago', st.fechaPago);
    fd.append('anonimo', anonimo && anonimo.checked ? '1' : '0');
    const banco = bancoOrigenDonacion();
    if (banco) fd.append('banco_origen', banco);
    if (st.telefono) fd.append('telefono_origen', st.telefono);
    if (st.cuenta) fd.append('cuenta_origen', st.cuenta);
    fd.append('comprobante', archivo);
    const btn = form.querySelector('button[type="submit"]');
    const textoOriginal = btn ? btn.textContent : '';
    st.enviando = true;
    if (btn) { btn.disabled = true; const span = btn.querySelector('span'); if (span) span.textContent = 'Enviando aporte…'; else btn.textContent = 'Enviando aporte…'; }
    try {
        const res = await subirFormData('/comcons/' + encodeURIComponent(String(st.id)) + '/donaciones', fd);
        if (!donacionState) return;
        donacionState.enviando = false;
        donacionState.exito = true;
        donacionState.respuesta = res;
        donacionState.paso = 'exito';
        renderPasoDonacion();
    } catch (err) {
        if (!donacionState) return;
        donacionState.enviando = false;
        alertaValidacionPago(mensajeError(err, 'No se pudo enviar el aporte.'), 'error');
        if (btn) { btn.disabled = false; const span = btn.querySelector('span'); if (span) span.textContent = 'Enviar aporte'; else btn.textContent = textoOriginal || 'Enviar aporte'; }
    }
}

async function abrirModalAporteConcurso(id) {
    if (!artistaActual) {
        showWarning('Inicia sesión para aportar al pozo del concurso.');
        return;
    }
    cerrarModalAporteConcurso(false);
    const overlay = document.createElement('div');
    overlay.id = 'comcons-dona-overlay';
    overlay.className = 'comcons-pago-overlay';
    overlay.innerHTML = `
        <div class="comcons-pago-sheet comcons-dona-sheet" role="dialog" aria-modal="true" aria-labelledby="comcons-dona-titulo">
            <div class="comcons-pago-top">
                <span class="comcons-pago-paso" id="comcons-dona-indicador"></span>
                <div class="comcons-pago-acciones-top">
                    <button type="button" class="comcons-pago-volver hidden" id="comcons-dona-volver" aria-label="Volver al paso anterior">
                        <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"></path><path d="m12 19-7-7 7-7"></path></svg>
                    </button>
                    <button type="button" class="comcons-pago-cerrar" id="comcons-dona-cerrar" aria-label="Cerrar">
                        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>
                    </button>
                </div>
            </div>
            <div class="comcons-pago-progreso" id="comcons-dona-progreso" aria-hidden="true"><span></span></div>
            <div class="comcons-pago-cuerpo" id="comcons-dona-cuerpo"></div>
        </div>`;
    document.body.appendChild(overlay);
    document.body.classList.add('comcons-modal-abierto');
    donacionState = {
        id, paso: 'monto_inicial', comcon: null, metodos: {}, tasa: 0,
        montoUSD: '5.00', montoCents: 500,
        metodo: null, banco: null, bancoOtro: '', telefono: '', telefonoNacional: '', cuenta: '',
        referenciaDatos: '', montoPagado: '', fechaPago: '', fechaCalendarioMes: '',
        exito: false, respuesta: null, procesando: false, enviando: false, procesoTimer: null, previewUrl: null
    };
    renderDonaCargando();
    overlay.addEventListener('click', (ev) => {
        const t = ev.target instanceof Element ? ev.target : null;
        if (ev.target === overlay) { cerrarModalAporteConcurso(false); return; }
        if (!t) return;
        if (t.closest('#comcons-dona-cerrar') || t.closest('[data-dona-cerrar]')) { cerrarModalAporteConcurso(false); return; }
        if (t.closest('[data-dona-ver-bases]') && donacionState && donacionState.comcon) {
            abrirBasesConcursoModal(donacionState.comcon);
            return;
        }
        if (t.closest('#comcons-dona-volver')) { retrocederPasoDonacion(); return; }
        const copyBtn = t.closest('[data-comcons-copy]');
        if (copyBtn) { ev.preventDefault(); copiarYFeedback(copyBtn); return; }
        const montoRapido = t.closest('[data-dona-monto-rapido]');
        if (montoRapido && donacionState) {
            const input = overlay.querySelector('#comcons-dona-monto');
            const val = montoRapido.getAttribute('data-dona-monto-rapido') || '5';
            if (input) { input.value = Number(val).toFixed(2); input.classList.remove('error'); }
            overlay.querySelectorAll('[data-dona-monto-rapido]').forEach((b) => {
                const activo = b === montoRapido;
                b.classList.toggle('activo', activo);
                b.setAttribute('aria-pressed', activo ? 'true' : 'false');
            });
            actualizarResumenMontoDonacion(overlay);
            const caja = overlay.querySelector('#dona-monto-caja-grande');
            if (caja && typeof caja.animate === 'function') {
                try {
                    caja.animate(
                        [{ transform: 'scale(1)' }, { transform: 'scale(1.025)' }, { transform: 'scale(1)' }],
                        { duration: 260, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
                    );
                } catch (e) { /* noop */ }
            }
            return;
        }
        const metodoBtn = t.closest('[data-dona-metodo]');
        if (metodoBtn && donacionState) {
            if (metodoBtn.disabled) return;
            donacionState.metodo = metodoBtn.getAttribute('data-dona-metodo');
            donacionState.banco = null;
            donacionState.bancoOtro = '';
            donacionState.telefono = '';
            donacionState.telefonoNacional = '';
            donacionState.cuenta = '';
            donacionState.referenciaDatos = '';
            donacionState.montoPagado = '';
            donacionState.fechaPago = '';
            donacionState.fechaCalendarioMes = '';
            overlay.querySelectorAll('[data-dona-metodo]').forEach((b) => {
                const sel = b === metodoBtn;
                b.classList.toggle('seleccionada', sel);
                b.setAttribute('aria-pressed', sel ? 'true' : 'false');
            });
            const cont = overlay.querySelector('[data-dona-metodo-continuar]');
            if (cont) cont.disabled = false;
            renderProgresoDonacion();
            return;
        }
        if (t.closest('[data-dona-metodo-continuar]') && donacionState && donacionState.metodo) {
            donacionState.paso = 'pago';
            renderPasoDonacion();
            return;
        }
        if (t.closest('[data-dona-yapague]') && donacionState) { iniciarProcesandoDonacion(); return; }
        const bancoBtn = t.closest('[data-dona-banco]');
        if (bancoBtn && donacionState) {
            const banco = bancoBtn.getAttribute('data-dona-banco');
            donacionState.banco = banco;
            overlay.querySelectorAll('[data-dona-banco]').forEach((b) => {
                const sel = b === bancoBtn;
                b.classList.toggle('seleccionada', sel);
                b.setAttribute('aria-pressed', sel ? 'true' : 'false');
            });
            const cajaOtro = overlay.querySelector('#comcons-dona-banco-otro-caja');
            const inputOtro = overlay.querySelector('#comcons-dona-banco-otro');
            const cont = overlay.querySelector('[data-dona-banco-continuar]');
            if (cajaOtro) cajaOtro.classList.toggle('hidden', banco !== 'Otro banco');
            if (banco === 'Otro banco') {
                if (inputOtro) { inputOtro.value = donacionState.bancoOtro || ''; inputOtro.focus(); }
                if (cont) cont.disabled = !(donacionState.bancoOtro && donacionState.bancoOtro.trim().length >= 2);
            } else if (cont) {
                cont.disabled = false;
            }
            return;
        }
        if (t.closest('[data-dona-banco-continuar]') && donacionState) {
            if (donacionState.banco === 'Otro banco' && !nombreBancoValido(donacionState.bancoOtro)) return;
            if (!donacionState.banco) return;
            donacionState.paso = donacionState.metodo === 'pago_movil' ? 'numero' : 'referencia';
            renderPasoDonacion();
            return;
        }
        const fechaToggle = t.closest('[data-dona-fecha-toggle]');
        if (fechaToggle && donacionState) {
            const panel = overlay.querySelector('#comcons-dona-calendario');
            if (panel && !panel.classList.contains('hidden')) cerrarCalendarioFechaDonacion(overlay);
            else {
                const hoyIso = fechaHoyISO();
                const base = esFechaPagoValida(donacionState.fechaPago) ? donacionState.fechaPago.slice(0, 7) : hoyIso.slice(0, 7);
                donacionState.fechaCalendarioMes = base <= hoyIso.slice(0, 7) ? base : hoyIso.slice(0, 7);
                renderCalendarioFechaDonacion(overlay);
            }
            return;
        }
        const calMes = t.closest('[data-dona-cal-mes]');
        if (calMes && donacionState) {
            const delta = Number(calMes.getAttribute('data-dona-cal-mes')) || 0;
            const actual = donacionState.fechaCalendarioMes || fechaHoyISO().slice(0, 7);
            const [a, m] = actual.split('-').map(Number);
            const d = new Date(a, m - 1 + delta, 1);
            const nuevo = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
            if (nuevo <= fechaHoyISO().slice(0, 7)) {
                donacionState.fechaCalendarioMes = nuevo;
                renderCalendarioFechaDonacion(overlay);
            }
            return;
        }
        const calDia = t.closest('[data-dona-cal-dia]');
        if (calDia && donacionState) {
            const iso = calDia.getAttribute('data-dona-cal-dia');
            if (!esFechaPagoValida(iso)) return;
            donacionState.fechaPago = iso;
            actualizarFechaCardDonacion(overlay);
            cerrarCalendarioFechaDonacion(overlay);
            const card = overlay.querySelector('#comcons-dona-fecha-campo');
            if (card) card.classList.remove('error');
            return;
        }
        if (t.closest('[data-dona-cal-hoy]') && donacionState) {
            donacionState.fechaPago = fechaHoyISO();
            actualizarFechaCardDonacion(overlay);
            cerrarCalendarioFechaDonacion(overlay);
            return;
        }
        if (t.closest('[data-dona-cal-cerrar]')) { cerrarCalendarioFechaDonacion(overlay); return; }
        if (t.closest('[data-dona-resumen-continuar]') && donacionState) {
            donacionState.paso = 'comprobante';
            renderPasoDonacion();
            return;
        }
        if (t.closest('[data-dona-archivo-cambiar]') && donacionState) {
            const input = overlay.querySelector('#comcons-dona-archivo-input');
            if (input) input.click();
            return;
        }
        if (t.closest('[data-dona-archivo-quitar]') && donacionState) {
            const input = overlay.querySelector('#comcons-dona-archivo-input');
            const zona = overlay.querySelector('#comcons-dona-archivo-zona');
            const titulo = overlay.querySelector('#comcons-dona-archivo-titulo');
            const subtitulo = overlay.querySelector('#comcons-dona-archivo-subtitulo');
            const acciones = overlay.querySelector('#comcons-dona-archivo-acciones');
            if (input) input.value = '';
            if (zona) zona.classList.remove('con-archivo');
            if (titulo) titulo.textContent = 'Sube tu comprobante de aporte';
            if (subtitulo) subtitulo.textContent = 'Toca para seleccionar una imagen';
            if (acciones) acciones.classList.add('hidden');
            if (donacionState.previewUrl) { try { URL.revokeObjectURL(donacionState.previewUrl); } catch (e) { /* noop */ } }
            donacionState.previewUrl = null;
            return;
        }
    });
    overlay.addEventListener('input', (ev) => {
        const t = ev.target;
        if (!t || !donacionState) return;
        if (t.id === 'comcons-dona-buscar-banco') { filtrarBancosDonacion(t.value); return; }
        if (t.id === 'comcons-dona-banco-otro') {
            const limpio = sanitizarNombreBanco(t.value);
            if (t.value !== limpio) t.value = limpio;
            donacionState.bancoOtro = limpio.trim();
            const cont = overlay.querySelector('[data-dona-banco-continuar]');
            if (cont && donacionState.banco === 'Otro banco') cont.disabled = !nombreBancoValido(donacionState.bancoOtro);
            return;
        }
        if (t.id === 'comcons-dona-referencia') {
            const limpio = sanitizarReferencia(t.value, donacionState.metodo);
            if (t.value !== limpio) t.value = limpio;
            donacionState.referenciaDatos = limpio;
            return;
        }
        if (t.id === 'comcons-dona-monto-final') {
            const formateado = formatearMontoInput(t, donacionState.metodo);
            donacionState.montoPagado = formateado;
            return;
        }
        if (t.id === 'comcons-dona-cuenta') {
            const limpio = sanitizarCuenta(t.value, donacionState.metodo);
            if (t.value !== limpio) t.value = limpio;
            donacionState.cuenta = limpio;
            return;
        }
        if (t.id === 'comcons-dona-numero') {
            const digitos = normalizarNumeroNacional(t.value);
            donacionState.telefonoNacional = digitos;
            t.value = formatearNumeroNacional(digitos);
            const campo = overlay.querySelector('#comcons-dona-telefono-campo');
            if (campo) campo.classList.remove('error');
            return;
        }
        if (t.id === 'comcons-dona-monto') {
            const limpio = sanitizarMonto(t.value);
            if (t.value !== limpio) t.value = limpio;
            const num = Number(String(limpio).replace(',', '.'));
            overlay.querySelectorAll('[data-dona-monto-rapido]').forEach((b) => {
                const activo = Number.isFinite(num) && num > 0 && Number(b.getAttribute('data-dona-monto-rapido')) === num;
                b.classList.toggle('activo', activo);
                b.setAttribute('aria-pressed', activo ? 'true' : 'false');
            });
            actualizarResumenMontoDonacion(overlay);
            return;
        }
        const campo = t.closest ? t.closest('.comcons-pago-campo, .comcons-pago-telefono-campo') : null;
        if (campo) campo.classList.remove('error');
    });
    overlay.addEventListener('change', (ev) => {
        const t = ev.target;
        if (!t || t.id !== 'comcons-dona-archivo-input' || !donacionState) return;
        const file = t.files && t.files[0];
        const zona = overlay.querySelector('#comcons-dona-archivo-zona');
        const titulo = overlay.querySelector('#comcons-dona-archivo-titulo');
        const subtitulo = overlay.querySelector('#comcons-dona-archivo-subtitulo');
        const acciones = overlay.querySelector('#comcons-dona-archivo-acciones');
        const resetear = () => {
            if (zona) zona.classList.remove('con-archivo');
            if (titulo) titulo.textContent = 'Sube tu comprobante de aporte';
            if (subtitulo) subtitulo.textContent = 'Toca para seleccionar una imagen';
            if (acciones) acciones.classList.add('hidden');
            if (donacionState && donacionState.previewUrl) { try { URL.revokeObjectURL(donacionState.previewUrl); } catch (e) { /* noop */ } }
            if (donacionState) donacionState.previewUrl = null;
        };
        if (!file) { resetear(); return; }
        if (file.size > 10 * 1024 * 1024) {
            t.value = ''; resetear();
            alertaValidacionPago('El comprobante supera el máximo de 10 MB.');
            return;
        }
        if (file.type && !file.type.startsWith('image/')) {
            t.value = ''; resetear();
            alertaValidacionPago('El comprobante debe ser una imagen.');
            return;
        }
        if (zona) zona.classList.add('con-archivo');
        if (titulo) titulo.textContent = '¡Comprobante listo!';
        if (subtitulo) subtitulo.textContent = '';
        if (acciones) acciones.classList.remove('hidden');
    });
    overlay.addEventListener('submit', (ev) => {
        const form = ev.target;
        if (!form || !donacionState) return;
        if (form.id === 'dona-form-monto-inicial') {
            ev.preventDefault();
            const input = form.querySelector('[name="monto_usd"]');
            const valor = String(input ? input.value : '').trim().replace(',', '.');
            const monto = Number(valor);
            if (!Number.isFinite(monto) || monto < 1) {
                if (input) input.classList.add('error');
                alertaValidacionPago('El aporte mínimo es de 1.00 USD.');
                return;
            }
            if (monto > 1000000) {
                alertaValidacionPago('El monto del aporte es demasiado alto.');
                return;
            }
            donacionState.montoUSD = monto.toFixed(2);
            donacionState.montoCents = Math.round(monto * 100);
            donacionState.paso = 'metodo';
            renderPasoDonacion();
            return;
        }
        if (form.id === 'dona-form-numero') {
            ev.preventDefault();
            const input = form.querySelector('[name="numero"]');
            const msg = form.querySelector('.comcons-form-msg');
            const campo = form.querySelector('#comcons-dona-telefono-campo');
            const digitos = normalizarNumeroNacional(input ? input.value : '');
            if (!numeroNacionalValido(digitos)) {
                if (campo) campo.classList.add('error');
                alertaValidacionPago('Ingresa un número válido de 10 dígitos (ej. 412 123 4567).');
                return;
            }
            donacionState.telefonoNacional = digitos;
            donacionState.telefono = '+58' + digitos;
            donacionState.paso = 'referencia';
            renderPasoDonacion();
            return;
        }
        if (form.id === 'dona-form-cuenta') {
            ev.preventDefault();
            const input = form.querySelector('[name="cuenta"]');
            const msg = form.querySelector('.comcons-form-msg');
            const valor = sanitizarCuenta(input ? input.value : '', donacionState.metodo);
            if (input) input.value = valor;
            if (!cuentaValida(valor, donacionState.metodo)) {
                const campo = form.querySelector('#comcons-dona-cuenta-campo');
                if (campo) campo.classList.add('error');
                alertaValidacionPago(donacionState.metodo === 'paypal'
                    ? 'Ingresa un correo de PayPal válido.'
                    : 'Ingresa un ID o correo de Binance válido, sin espacios.');
                return;
            }
            donacionState.cuenta = valor;
            donacionState.paso = 'referencia';
            renderPasoDonacion();
            return;
        }
        if (form.id === 'dona-form-referencia') {
            ev.preventDefault();
            const input = form.querySelector('[name="referencia"]');
            const msg = form.querySelector('.comcons-form-msg');
            const valor = sanitizarReferencia(input ? input.value : '', donacionState.metodo);
            if (input) input.value = valor;
            if (!referenciaValida(valor, donacionState.metodo)) {
                const campo = form.querySelector('#comcons-dona-referencia-campo');
                if (campo) campo.classList.add('error');
                alertaValidacionPago(esMetodoBancario(donacionState.metodo)
                    ? 'La referencia debe contener solo números (mínimo 3 dígitos).'
                    : 'La referencia debe contener solo letras y números, sin espacios (mínimo 4).');
                return;
            }
            donacionState.referenciaDatos = valor;
            donacionState.paso = 'monto';
            renderPasoDonacion();
            return;
        }
        if (form.id === 'dona-form-monto') {
            ev.preventDefault();
            const input = form.querySelector('[name="monto"]');
            const msg = form.querySelector('.comcons-form-msg');
            const campo = form.querySelector('#comcons-dona-monto-campo-final');
            const valor = formatearMontoInput(input || document.createElement('input'), donacionState.metodo);
            if (!valor || !montoValido(valor)) {
                if (campo) campo.classList.add('error');
                alertaValidacionPago('Ingresa el monto exacto que pagaste (solo números).');
                return;
            }
            donacionState.montoPagado = valor;
            donacionState.paso = 'fecha';
            renderPasoDonacion();
            return;
        }
        if (form.id === 'dona-form-fecha') {
            ev.preventDefault();
            if (!esFechaPagoValida(donacionState.fechaPago)) {
                const card = form.querySelector('#comcons-dona-fecha-campo');
                if (card) card.classList.add('error');
                alertaValidacionPago('Selecciona la fecha en que realizaste la transacción.');
                return;
            }
            donacionState.paso = 'resumen';
            renderPasoDonacion();
            return;
        }
        if (form.id === 'dona-form-comprobante') {
            ev.preventDefault();
            enviarDonacionFinal(form);
            return;
        }
    });
    aporteKeyHandler = (ev) => {
        if (ev.key === 'Escape') {
            const cal = document.getElementById('comcons-dona-calendario');
            if (document.getElementById('comcons-bases-overlay')) return;
            if (cal && !cal.classList.contains('hidden')) { cerrarCalendarioFechaDonacion(overlay); return; }
            ev.preventDefault();
            cerrarModalAporteConcurso(false);
        }
    };
    document.addEventListener('keydown', aporteKeyHandler);
    try {
        const [detalle, metodosRes, tasaRes] = await Promise.all([
            apiRequest('/comcons/' + encodeURIComponent(String(id)), { cache: 'no-store' }),
            apiRequest('/comcons/metodos-pago').catch(() => null),
            cargarTasaBcv().catch(() => tasaBcvCache)
        ]);
        if (!document.getElementById('comcons-dona-overlay')) return;
        if (!detalle || !detalle.success || !detalle.comcon) throw new Error('No se pudo cargar el concurso.');
        const comcon = detalle.comcon;
        if (!comcon.puede_recibir_aportes) throw new Error('Este concurso ya no está recibiendo aportes al pozo.');
        const metodos = (metodosRes && metodosRes.success && metodosRes.metodos) ? metodosRes.metodos : {};
        const hayMetodos = ['pago_movil', 'transferencia', 'binance', 'paypal'].some((m) => metodoConfigurado(m, metodos));
        if (!hayMetodos) throw new Error('No hay métodos de pago configurados para recibir aportes.');
        const live = Number(tasaRes && (tasaRes.valor != null ? tasaRes.valor : tasaRes.tasa));
        const manual = Number(metodos.tasa_ves_por_usd || 0);
        donacionState.comcon = comcon;
        donacionState.metodos = metodos;
        donacionState.tasa = live > 0 ? live : (manual > 0 ? manual : 0);
        donacionState.paso = 'monto_inicial';
        renderPasoDonacion();
    } catch (e) {
        if (!document.getElementById('comcons-dona-overlay')) return;
        cerrarModalAporteConcurso(false);
        showError(mensajeError(e, 'No se pudo abrir el aporte al pozo.'));
    }
}

function htmlPasoComprobante() {
    const modal = pagoModal;
    if (!modal || !modal.comcon) return '';
    return `
        <div class="comcons-pago-meta">
            <span class="comcons-pago-chip">Último paso</span>
        </div>
        <h3 id="comcons-pago-titulo" class="comcons-pago-titulo">Adjunta tu comprobante</h3>
        <p class="comcons-pago-sub">Sube una captura clara del comprobante de pago y toca <strong>Finalizar</strong>.</p>
        <form id="comcons-modal-form-pago" class="comcons-form comcons-pago-form" novalidate>
            <label class="comcons-pago-archivo" id="comcons-pago-archivo-zona">
                <input type="file" name="comprobante" id="comcons-pago-archivo-input" accept="image/*" required>
                <span class="comcons-pago-archivo-icono" aria-hidden="true">
                    <svg class="comcons-pago-archivo-icono-subir" xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4"></path><path d="m7 9 5-5 5 5"></path><path d="M4 16v2.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V16"></path></svg>
                    <svg class="comcons-pago-archivo-icono-listo" xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
                </span>
                <span class="comcons-pago-archivo-texto">
                    <strong id="comcons-pago-archivo-titulo">Sube tu comprobante de pago</strong>
                    <small id="comcons-pago-archivo-subtitulo">Toca para seleccionar una imagen</small>
                </span>
                <span class="comcons-pago-archivo-cta" id="comcons-pago-archivo-cta" aria-hidden="true">Seleccionar imagen</span>
            </label>
            <div class="comcons-pago-archivo-acciones hidden" id="comcons-pago-archivo-acciones">
                <button type="button" class="comcons-pago-accion-archivo" id="comcons-pago-ver-archivo" data-comcons-ver-comprobante>Ver imagen</button>
                <button type="button" class="comcons-pago-accion-archivo" id="comcons-pago-cambiar-archivo" data-comcons-cambiar-comprobante>Cambiar imagen</button>
                <button type="button" class="comcons-pago-accion-archivo comcons-pago-accion-quitar" id="comcons-pago-quitar-archivo" data-comcons-quitar-comprobante>Quitar imagen</button>
            </div>
            <div class="comcons-form-msg" role="alert" aria-live="polite"></div>
            <p class="comcons-pago-nota-discreta">
                <svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="10" rx="2.5"></rect><path d="M8 10V7a4 4 0 0 1 8 0v3"></path></svg>
                <span>Uso exclusivo para verificar tu pago · JPG, PNG o WEBP · máx. 10 MB</span>
            </p>
            <div class="comcons-bases-acepto">
                <input type="checkbox" id="comcons-pago-acepto-bases" name="acepto_bases" value="1">
                <label for="comcons-pago-acepto-bases">He leído y acepto las</label>
                <button type="button" class="comcons-bases-link" data-comcons-ver-bases>bases del concurso</button>
            </div>
            <div class="comcons-pago-footer">
                <button type="submit" class="comcons-btn comcons-btn-primario comcons-pago-btn">
                    <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>
                    <span>Finalizar</span>
                </button>
            </div>
        </form>`;
}

function htmlPasoExito() {
    const modal = pagoModal;
    if (!modal || !modal.comcon) return '';
    const c = modal.comcon;
    const esPre = !!c.preinscripcion_abierta && !c.inscripcion_abierta;
    const res = modal.respuesta || {};
    const origen = resumenOrigenPago();
    const montoTexto = modal.montoPagado || montoPagoTexto(modal, false);
    return `
        <div class="comcons-pago-exito">
            <div class="comcons-pago-exito-icono" aria-hidden="true">
                <svg xmlns="http://www.w3.org/2000/svg" width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
            </div>
            <span class="comcons-pago-chip">${esPre ? 'Preinscripción' : 'Inscripción'}</span>
            <h3 id="comcons-pago-titulo" class="comcons-pago-titulo">${esPre ? '¡Preinscripción enviada!' : '¡Pago enviado!'}</h3>
            <p class="comcons-pago-sub">${escapeHtml(res.message || 'Tu comprobante quedó en revisión.')} El administrador lo verificará y ${esPre ? 'tu plaza quedará reservada' : 'podrás subir tu obra del concurso'}.</p>
            <div class="comcons-pago-exito-resumen">
                <div><span>Estado</span><strong class="comcons-pago-estado-pendiente">En revisión</strong></div>
                <div><span>Método</span><strong>${escapeHtml(metodoEtiqueta(modal.metodo))}</strong></div>
                ${origen ? `<div><span>Origen</span><strong>${escapeHtml(origen)}</strong></div>` : ''}
                <div><span>Monto pagado</span><strong>${escapeHtml(montoTexto)}</strong></div>
                ${modal.referencia ? `<div><span>Referencia</span><strong>${escapeHtml(modal.referencia)}</strong></div>` : ''}
                ${modal.fechaPago ? `<div><span>Fecha del pago</span><strong>${escapeHtml(formatearFechaPagoDia(modal.fechaPago))}</strong></div>` : ''}
            </div>
            <div class="comcons-pago-siguientes">
                <strong>¿Qué sigue?</strong>
                <ol>
                    <li>Revisamos tu comprobante y confirmamos el pago.</li>
                    <li>${esPre ? 'Tu plaza queda reservada para cuando abra el concurso.' : 'Se habilita la subida de tu obra del concurso.'}</li>
                    <li>Puedes seguir el estado desde tu perfil en Comcons.</li>
                </ol>
            </div>
            <div class="comcons-pago-footer">
                <button type="button" class="comcons-btn comcons-btn-primario comcons-pago-btn" data-comcons-modal-cerrar>Listo</button>
            </div>
        </div>`;
}

function renderPasoPago() {
    const modal = pagoModal;
    const body = document.getElementById('comcons-pago-cuerpo');
    const bar = document.getElementById('comcons-pago-progreso');
    if (!modal || !body) return;
    if (bar) bar.classList.remove('hidden');
    const paso = modal.paso;
    renderProgresoModal(paso);
    if (paso === 'metodo') body.innerHTML = htmlPasoMetodo();
    else if (paso === 'pago') body.innerHTML = htmlPasoPago();
    else if (paso === 'banco') body.innerHTML = htmlPasoBanco();
    else if (paso === 'numero') body.innerHTML = htmlPasoNumero();
    else if (paso === 'cuenta') body.innerHTML = htmlPasoCuenta();
    else if (paso === 'referencia') body.innerHTML = htmlPasoReferencia();
    else if (paso === 'monto') body.innerHTML = htmlPasoMonto();
    else if (paso === 'fecha') body.innerHTML = htmlPasoFecha();
    else if (paso === 'resumen') body.innerHTML = htmlPasoResumen();
    else if (paso === 'comprobante') body.innerHTML = htmlPasoComprobante();
    else body.innerHTML = htmlPasoExito();
    body.scrollTop = 0;
}

function retrocederPasoPago() {
    if (!pagoModal || pagoModal.procesando) return;
    const anterior = pasoAnteriorModal(pagoModal);
    if (!anterior) return;
    pagoModal.paso = anterior;
    renderPasoPago();
}

function iniciarProcesandoPago() {
    if (!pagoModal || pagoModal.procesando) return;
    pagoModal.procesando = true;
    actualizarBotonVolverModal();
    const volver = document.getElementById('comcons-pago-volver');
    if (volver) volver.classList.add('hidden');
    const body = document.getElementById('comcons-pago-cuerpo');
    if (body) {
        body.innerHTML = `<div class="comcons-pago-procesando" role="status" aria-live="polite">
            <span class="comcons-pago-procesando-anillo" aria-hidden="true"><span class="comcons-pago-spinner"></span></span>
            <strong>Procesando pago…</strong>
            <span>Un momento, estamos preparando el siguiente paso.</span>
        </div>`;
    }
    pagoModal.procesoTimer = setTimeout(() => {
        if (!pagoModal) return;
        pagoModal.procesando = false;
        pagoModal.paso = (pagoModal.metodo === 'pago_movil' || pagoModal.metodo === 'transferencia') ? 'banco' : 'cuenta';
        renderPasoPago();
    }, 1600);
}

function cerrarModalPago() {
    const modal = pagoModal;
    if (!modal) return;
    cerrarBasesConcursoModal();
    if (modal.procesoTimer) clearTimeout(modal.procesoTimer);
    quitarOverlayVerificandoPago();
    if (modal.previewUrl) { try { URL.revokeObjectURL(modal.previewUrl); } catch (e) { /* noop */ } }
    pagoModal = null;
    document.body.classList.remove('comcons-modal-abierto');
    if (pagoModalKeyHandler) {
        document.removeEventListener('keydown', pagoModalKeyHandler);
        pagoModalKeyHandler = null;
    }
    const overlay = document.getElementById('comcons-pago-overlay');
    if (overlay) {
        overlay.classList.add('saliendo');
        setTimeout(() => { overlay.remove(); }, 220);
    }
    if (modal.exito && modal.origen === 'detalle') {
        const seccion = document.getElementById('comcons');
        if (seccion && !seccion.classList.contains('hidden') && vista === 'detalle' && Number(concursoActualId) === Number(modal.id)) {
            renderDetalle(modal.id, { enfoque: 'inscripcion' });
        }
    } else if (modal.exito && modal.origen === 'lista') {
        const seccion = document.getElementById('comcons');
        if (seccion && !seccion.classList.contains('hidden') && vista === 'lista') {
            renderLista();
        }
    }
}

function abrirVisorComprobante(overlay) {
    if (!pagoModal || !overlay) return;
    let url = pagoModal.previewUrl;
    if (!url) {
        const input = overlay.querySelector('#comcons-pago-archivo-input');
        const file = input && input.files && input.files[0];
        if (!file) return;
        try { url = URL.createObjectURL(file); pagoModal.previewUrl = url; } catch (e) { return; }
    }
    const existente = overlay.querySelector('#comcons-pago-ver-imagen');
    if (existente) existente.remove();
    const visor = document.createElement('div');
    visor.id = 'comcons-pago-ver-imagen';
    visor.className = 'comcons-pago-ver-imagen';
    visor.setAttribute('role', 'dialog');
    visor.setAttribute('aria-modal', 'true');
    visor.setAttribute('aria-label', 'Vista previa del comprobante');
    visor.innerHTML = `
        <div class="comcons-pago-ver-imagen-top">
            <span>Vista previa del comprobante</span>
            <button type="button" class="comcons-pago-ver-imagen-cerrar" aria-label="Cerrar vista previa">✕</button>
        </div>
        <div class="comcons-pago-ver-imagen-lienzo">
            <img src="${url}" alt="Comprobante de pago adjunto">
        </div>`;
    visor.addEventListener('click', (ev) => {
        const target = ev.target instanceof Element ? ev.target : null;
        if (!target) return;
        if (target === visor || target.closest('.comcons-pago-ver-imagen-cerrar') || target.closest('.comcons-pago-ver-imagen-lienzo')) {
            visor.remove();
        }
    });
    overlay.appendChild(visor);
}

function crearModalPagoBase() {
    const existente = document.getElementById('comcons-pago-overlay');
    if (existente) existente.remove();
    const overlay = document.createElement('div');
    overlay.id = 'comcons-pago-overlay';
    overlay.className = 'comcons-pago-overlay';
    overlay.innerHTML = `
        <div class="comcons-pago-sheet" role="dialog" aria-modal="true" aria-labelledby="comcons-pago-titulo">
            <div class="comcons-pago-top">
                <span class="comcons-pago-paso" id="comcons-pago-indicador"></span>
                <div class="comcons-pago-acciones-top">
                    <button type="button" class="comcons-pago-volver hidden" id="comcons-pago-volver" aria-label="Volver al paso anterior">
                        <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"></path><path d="m12 19-7-7 7-7"></path></svg>
                    </button>
                    <button type="button" class="comcons-pago-cerrar" id="comcons-pago-cerrar" aria-label="Cerrar">
                        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>
                    </button>
                </div>
            </div>
            <div class="comcons-pago-progreso hidden" id="comcons-pago-progreso" aria-hidden="true"><span></span></div>
            <div class="comcons-pago-cuerpo" id="comcons-pago-cuerpo"></div>
        </div>`;
    document.body.appendChild(overlay);
    document.body.classList.add('comcons-modal-abierto');
    overlay.addEventListener('click', (ev) => {
        if (ev.target === overlay) { cerrarModalPago(); return; }
        const t = ev.target instanceof Element ? ev.target : null;
        if (!t) return;
        if (t.closest('[data-comcons-ver-bases]') && pagoModal && pagoModal.comcon) {
            abrirBasesConcursoModal(pagoModal.comcon);
            return;
        }
        const copyBtn = t.closest('[data-comcons-copy]');
        if (copyBtn) { ev.preventDefault(); copiarYFeedback(copyBtn); return; }
        if (t.closest('#comcons-pago-volver')) { retrocederPasoPago(); return; }
        const fechaToggle = t.closest('[data-comcons-fecha-toggle]');
        if (fechaToggle && pagoModal) {
            const panel = overlay.querySelector('#comcons-pago-calendario');
            if (panel && !panel.classList.contains('hidden')) {
                cerrarCalendarioFechaModal(overlay);
            } else {
                const hoyIso = fechaHoyISO();
                const base = esFechaPagoValida(pagoModal.fechaPago) ? pagoModal.fechaPago.slice(0, 7) : hoyIso.slice(0, 7);
                pagoModal.fechaCalendarioMes = base <= hoyIso.slice(0, 7) ? base : hoyIso.slice(0, 7);
                renderCalendarioFechaModal(overlay);
            }
            return;
        }
        const calMes = t.closest('[data-comcons-cal-mes]');
        if (calMes && pagoModal) {
            const delta = Number(calMes.getAttribute('data-comcons-cal-mes')) || 0;
            const actual = pagoModal.fechaCalendarioMes || fechaHoyISO().slice(0, 7);
            const [a, m] = actual.split('-').map(Number);
            const d = new Date(a, m - 1 + delta, 1);
            const nuevo = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
            if (nuevo <= fechaHoyISO().slice(0, 7)) {
                pagoModal.fechaCalendarioMes = nuevo;
                renderCalendarioFechaModal(overlay);
            }
            return;
        }
        const calDia = t.closest('[data-comcons-cal-dia]');
        if (calDia && pagoModal) {
            const iso = calDia.getAttribute('data-comcons-cal-dia');
            if (!esFechaPagoValida(iso)) return;
            pagoModal.fechaPago = iso;
            actualizarFechaCardModal(overlay);
            cerrarCalendarioFechaModal(overlay);
            const card = overlay.querySelector('#comcons-pago-fecha-campo');
            if (card) card.classList.remove('error');
            const msg = overlay.querySelector('#comcons-modal-form-fecha .comcons-form-msg');
            if (msg) setMsg(msg, '', '');
            return;
        }
        if (t.closest('[data-comcons-cal-hoy]') && pagoModal) {
            pagoModal.fechaPago = fechaHoyISO();
            actualizarFechaCardModal(overlay);
            cerrarCalendarioFechaModal(overlay);
            const card = overlay.querySelector('#comcons-pago-fecha-campo');
            if (card) card.classList.remove('error');
            const msg = overlay.querySelector('#comcons-modal-form-fecha .comcons-form-msg');
            if (msg) setMsg(msg, '', '');
            return;
        }
        if (t.closest('[data-comcons-cal-cerrar]')) { cerrarCalendarioFechaModal(overlay); return; }
        if (t.closest('[data-comcons-ver-comprobante]') && pagoModal) {
            abrirVisorComprobante(overlay);
            return;
        }
        if (t.closest('[data-comcons-cambiar-comprobante]') && pagoModal) {
            const input = overlay.querySelector('#comcons-pago-archivo-input');
            if (input) input.click();
            return;
        }
        if (t.closest('[data-comcons-quitar-comprobante]') && pagoModal) {
            const input = overlay.querySelector('#comcons-pago-archivo-input');
            const zona = overlay.querySelector('#comcons-pago-archivo-zona');
            const titulo = overlay.querySelector('#comcons-pago-archivo-titulo');
            const subtitulo = overlay.querySelector('#comcons-pago-archivo-subtitulo');
            const acciones = overlay.querySelector('#comcons-pago-archivo-acciones');
            const visor = overlay.querySelector('#comcons-pago-ver-imagen');
            if (visor) visor.remove();
            if (input) input.value = '';
            if (zona) zona.classList.remove('con-archivo');
            if (titulo) titulo.textContent = 'Sube tu comprobante de pago';
            if (subtitulo) subtitulo.textContent = 'Toca para seleccionar una imagen';
            if (acciones) acciones.classList.add('hidden');
            if (pagoModal.previewUrl) { try { URL.revokeObjectURL(pagoModal.previewUrl); } catch (e) { /* noop */ } }
            pagoModal.previewUrl = null;
            const msg = overlay.querySelector('#comcons-modal-form-pago .comcons-form-msg');
            if (msg) setMsg(msg, '', '');
            return;
        }
        const metodoBtn = t.closest('[data-comcons-modal-metodo]');
        if (metodoBtn && pagoModal) {
            if (metodoBtn.disabled) return;
            pagoModal.metodo = metodoBtn.getAttribute('data-comcons-modal-metodo');
            pagoModal.banco = null;
            pagoModal.bancoOtro = '';
            pagoModal.telefono = '';
            pagoModal.telefonoNacional = '';
            pagoModal.cuenta = '';
            pagoModal.referenciaDatos = '';
            pagoModal.montoPagado = '';
            pagoModal.fechaPago = '';
            pagoModal.fechaCalendarioMes = '';
            overlay.querySelectorAll('[data-comcons-modal-metodo]').forEach((b) => {
                const sel = b === metodoBtn;
                b.classList.toggle('seleccionada', sel);
                b.setAttribute('aria-pressed', sel ? 'true' : 'false');
            });
            const cont = overlay.querySelector('[data-comcons-modal-continuar-metodo]');
            if (cont) cont.disabled = false;
            return;
        }
        const continuarMetodo = t.closest('[data-comcons-modal-continuar-metodo]');
        if (continuarMetodo && pagoModal && pagoModal.metodo) {
            pagoModal.paso = 'pago';
            renderPasoPago();
            return;
        }
        const yaPague = t.closest('[data-comcons-modal-yapague]');
        if (yaPague && pagoModal) { iniciarProcesandoPago(); return; }
        const bancoBtn = t.closest('[data-comcons-modal-banco]');
        if (bancoBtn && pagoModal) {
            const banco = bancoBtn.getAttribute('data-comcons-modal-banco');
            pagoModal.banco = banco;
            overlay.querySelectorAll('[data-comcons-modal-banco]').forEach((b) => {
                const sel = b === bancoBtn;
                b.classList.toggle('seleccionada', sel);
                b.setAttribute('aria-pressed', sel ? 'true' : 'false');
            });
            const cajaOtro = overlay.querySelector('#comcons-pago-banco-otro-caja');
            const inputOtro = overlay.querySelector('#comcons-pago-banco-otro');
            const cont = overlay.querySelector('[data-comcons-modal-banco-continuar]');
            if (cajaOtro) cajaOtro.classList.toggle('hidden', banco !== 'Otro banco');
            if (banco === 'Otro banco') {
                if (inputOtro) { inputOtro.value = pagoModal.bancoOtro || ''; inputOtro.focus(); }
                if (cont) cont.disabled = !(pagoModal.bancoOtro && pagoModal.bancoOtro.trim().length >= 2);
            } else if (cont) {
                cont.disabled = false;
            }
            return;
        }
        const bancoContinuar = t.closest('[data-comcons-modal-banco-continuar]');
        if (bancoContinuar && pagoModal) {
            if (pagoModal.banco === 'Otro banco' && !nombreBancoValido(pagoModal.bancoOtro)) return;
            if (!pagoModal.banco) return;
            pagoModal.paso = pagoModal.metodo === 'pago_movil' ? 'numero' : 'referencia';
            renderPasoPago();
            return;
        }
        const resumenContinuar = t.closest('[data-comcons-modal-resumen-continuar]');
        if (resumenContinuar && pagoModal) {
            pagoModal.paso = 'comprobante';
            renderPasoPago();
            return;
        }
        const reintentar = t.closest('[data-comcons-modal-reintentar]');
        if (reintentar && pagoModal) {
            const id = pagoModal.id;
            cerrarModalPago();
            if (id) abrirModalPagoConcurso(id);
            return;
        }
        const cerrar = t.closest('[data-comcons-modal-cerrar]');
        if (cerrar) { cerrarModalPago(); return; }
    });
    overlay.addEventListener('input', (ev) => {
        const t = ev.target;
        if (!t || !pagoModal) return;
        if (t.id === 'comcons-pago-buscar-banco') { filtrarBancos(t.value); return; }
        if (t.id === 'comcons-pago-banco-otro') {
            const limpio = sanitizarNombreBanco(t.value);
            if (t.value !== limpio) t.value = limpio;
            pagoModal.bancoOtro = limpio.trim();
            const cont = overlay.querySelector('[data-comcons-modal-banco-continuar]');
            if (cont && pagoModal.banco === 'Otro banco') cont.disabled = !nombreBancoValido(pagoModal.bancoOtro);
            return;
        }
        if (t.id === 'comcons-pago-referencia') {
            const limpio = sanitizarReferencia(t.value, pagoModal.metodo);
            if (t.value !== limpio) t.value = limpio;
            pagoModal.referenciaDatos = limpio;
        }
        if (t.id === 'comcons-pago-monto') {
            const formateado = formatearMontoInput(t, pagoModal.metodo);
            pagoModal.montoPagado = formateado;
        }
        if (t.id === 'comcons-pago-cuenta') {
            const limpio = sanitizarCuenta(t.value, pagoModal.metodo);
            if (t.value !== limpio) t.value = limpio;
            pagoModal.cuenta = limpio;
        }
        if (t.id === 'comcons-pago-numero') {
            const digitos = normalizarNumeroNacional(t.value);
            pagoModal.telefonoNacional = digitos;
            t.value = formatearNumeroNacional(digitos);
            const campo = overlay.querySelector('#comcons-pago-telefono-campo');
            if (campo) campo.classList.remove('error');
        }
        const campo = t.closest ? t.closest('.comcons-pago-campo, .comcons-pago-telefono-campo, .comcons-pago-fecha-card') : null;
        if (campo) campo.classList.remove('error');
        const form = t.closest ? t.closest('form') : null;
        if (form) {
            const msg = form.querySelector('.comcons-form-msg');
            if (msg && msg.textContent) setMsg(msg, '', '');
        }
    });
    overlay.addEventListener('change', (ev) => {
        const t = ev.target;
        if (!t || t.id !== 'comcons-pago-archivo-input' || !pagoModal) return;
        const file = t.files && t.files[0];
        const zona = overlay.querySelector('#comcons-pago-archivo-zona');
        const titulo = overlay.querySelector('#comcons-pago-archivo-titulo');
        const subtitulo = overlay.querySelector('#comcons-pago-archivo-subtitulo');
        const acciones = overlay.querySelector('#comcons-pago-archivo-acciones');
        const msg = overlay.querySelector('#comcons-modal-form-pago .comcons-form-msg');
        const visor = overlay.querySelector('#comcons-pago-ver-imagen');
        if (visor) visor.remove();
        const resetear = () => {
            if (zona) zona.classList.remove('con-archivo');
            if (titulo) titulo.textContent = 'Sube tu comprobante de pago';
            if (subtitulo) subtitulo.textContent = 'Toca para seleccionar una imagen';
            if (acciones) acciones.classList.add('hidden');
            if (pagoModal.previewUrl) { try { URL.revokeObjectURL(pagoModal.previewUrl); } catch (e) { /* noop */ } }
            pagoModal.previewUrl = null;
        };
        if (!file) { resetear(); return; }
        if (file.size > 10 * 1024 * 1024) {
            t.value = '';
            resetear();
            alertaValidacionPago('El comprobante supera el máximo de 10 MB.');
            return;
        }
        if (file.type && !file.type.startsWith('image/')) {
            t.value = '';
            resetear();
            alertaValidacionPago('El comprobante debe ser una imagen.');
            return;
        }
        if (msg) setMsg(msg, '', '');
        if (pagoModal.previewUrl) { try { URL.revokeObjectURL(pagoModal.previewUrl); } catch (e) { /* noop */ } }
        try { pagoModal.previewUrl = URL.createObjectURL(file); } catch (e) { pagoModal.previewUrl = null; }
        if (zona) zona.classList.add('con-archivo');
        if (titulo) titulo.textContent = '¡Comprobante listo!';
        if (subtitulo) subtitulo.textContent = '';
        if (acciones) acciones.classList.remove('hidden');
    });
    overlay.addEventListener('submit', (ev) => {
        const form = ev.target;
        if (!form || !pagoModal) return;
        if (form.id === 'comcons-modal-form-numero') {
            ev.preventDefault();
            const input = form.querySelector('[name="numero"]');
            const msg = form.querySelector('.comcons-form-msg');
            const campo = form.querySelector('#comcons-pago-telefono-campo');
            const digitos = normalizarNumeroNacional(input ? input.value : '');
            if (!numeroNacionalValido(digitos)) {
                if (campo) campo.classList.add('error');
                alertaValidacionPago('Ingresa un número válido de 10 dígitos (ej. 412 123 4567).');
                return;
            }
            pagoModal.telefonoNacional = digitos;
            pagoModal.telefono = '+58' + digitos;
            pagoModal.paso = 'referencia';
            renderPasoPago();
            return;
        }
        if (form.id === 'comcons-modal-form-cuenta') {
            ev.preventDefault();
            const input = form.querySelector('[name="cuenta"]');
            const msg = form.querySelector('.comcons-form-msg');
            const valor = sanitizarCuenta(input ? input.value : '', pagoModal.metodo);
            if (input) input.value = valor;
            if (!cuentaValida(valor, pagoModal.metodo)) {
                const campo = form.querySelector('#comcons-pago-cuenta-campo');
                if (campo) campo.classList.add('error');
                alertaValidacionPago(pagoModal.metodo === 'paypal'
                    ? 'Ingresa un correo de PayPal válido.'
                    : 'Ingresa un ID o correo de Binance válido, sin espacios.');
                return;
            }
            pagoModal.cuenta = valor;
            pagoModal.paso = 'referencia';
            renderPasoPago();
            return;
        }
        if (form.id === 'comcons-modal-form-referencia') {
            ev.preventDefault();
            const input = form.querySelector('[name="referencia"]');
            const msg = form.querySelector('.comcons-form-msg');
            const campo = form.querySelector('#comcons-pago-referencia-campo');
            const valor = sanitizarReferencia(input ? input.value : '', pagoModal.metodo);
            if (input) input.value = valor;
            if (!referenciaValida(valor, pagoModal.metodo)) {
                if (campo) campo.classList.add('error');
                alertaValidacionPago(esMetodoBancario(pagoModal.metodo)
                    ? 'La referencia debe tener solo números (mínimo 3 dígitos).'
                    : 'La referencia debe tener solo letras y números, sin espacios (mínimo 4).');
                return;
            }
            pagoModal.referenciaDatos = valor;
            pagoModal.paso = 'monto';
            renderPasoPago();
            return;
        }
        if (form.id === 'comcons-modal-form-monto') {
            ev.preventDefault();
            const input = form.querySelector('[name="monto"]');
            const msg = form.querySelector('.comcons-form-msg');
            const campo = form.querySelector('#comcons-pago-monto-campo');
            const valor = formatearMontoInput(input || document.createElement('input'), pagoModal.metodo);
            if (!valor || !montoValido(valor)) {
                if (campo) campo.classList.add('error');
                alertaValidacionPago('Ingresa el monto exacto que pagaste (solo números).');
                return;
            }
            pagoModal.montoPagado = valor;
            pagoModal.paso = 'fecha';
            renderPasoPago();
            return;
        }
        if (form.id === 'comcons-modal-form-fecha') {
            ev.preventDefault();
            const msg = form.querySelector('.comcons-form-msg');
            const campo = form.querySelector('#comcons-pago-fecha-campo');
            const valor = pagoModal.fechaPago || '';
            if (!esFechaPagoValida(valor)) {
                if (campo) campo.classList.add('error');
                cerrarCalendarioFechaModal(overlay);
                alertaValidacionPago('Selecciona una fecha válida desde el calendario. No puede ser futura.');
                return;
            }
            pagoModal.paso = 'resumen';
            renderPasoPago();
            return;
        }
        if (form.id === 'comcons-modal-form-pago') {
            ev.preventDefault();
            enviarComprobanteModal(form);
        }
    });
    pagoModalKeyHandler = (ev) => {
        if (ev.key !== 'Escape' || !pagoModal) return;
        const visor = document.getElementById('comcons-pago-ver-imagen');
        if (visor) { visor.remove(); return; }
        cerrarModalPago();
    };
    document.addEventListener('keydown', pagoModalKeyHandler);
    const btnCerrar = overlay.querySelector('#comcons-pago-cerrar');
    if (btnCerrar) btnCerrar.addEventListener('click', cerrarModalPago);
    return overlay;
}

function mostrarOverlayVerificandoPago() {
    quitarOverlayVerificandoPago();
    const overlay = document.getElementById('comcons-pago-overlay');
    if (!overlay) return;
    const div = document.createElement('div');
    div.id = 'comcons-pago-verificando';
    div.className = 'comcons-pago-verificando';
    div.setAttribute('role', 'status');
    div.setAttribute('aria-live', 'polite');
    div.innerHTML = `
        <span class="comcons-pago-procesando-anillo" aria-hidden="true"><span class="comcons-pago-spinner"></span></span>
        <strong>Tu pago está en verificación…</strong>
        <span>Estamos comprobando los datos y registrando tu pago.</span>
        <small class="comcons-pago-verificando-nota">No cierres esta ventana.</small>`;
    overlay.appendChild(div);
}

function quitarOverlayVerificandoPago() {
    const el = document.getElementById('comcons-pago-verificando');
    if (el) el.remove();
}

async function enviarComprobanteModal(form) {
    if (!pagoModal || pagoModal.enviando) return;
    const msg = form.querySelector('.comcons-form-msg');
    const btn = form.querySelector('button[type="submit"]');
    const fileInput = form.querySelector('input[name="comprobante"]');
    if (!pagoModal.referenciaDatos || pagoModal.referenciaDatos.length < 3) {
        alertaValidacionPago('Falta el número de referencia del pago.');
        return;
    }
    if (!pagoModal.montoPagado) {
        alertaValidacionPago('Falta el monto exacto pagado.');
        return;
    }
    if (!esFechaPagoValida(pagoModal.fechaPago)) {
        alertaValidacionPago('Falta la fecha en que realizaste el pago.');
        return;
    }
    if (!fileInput || !fileInput.files || !fileInput.files[0]) {
        alertaValidacionPago('Debes adjuntar la imagen del comprobante de pago.');
        return;
    }
    const archivo = fileInput.files[0];
    if (archivo.size > 10 * 1024 * 1024) {
        alertaValidacionPago('El comprobante supera el máximo de 10 MB.');
        return;
    }
    if (archivo.type && !archivo.type.startsWith('image/')) {
        alertaValidacionPago('El comprobante debe ser una imagen.');
        return;
    }
    const aceptoBases = form.querySelector('#comcons-pago-acepto-bases');
    if (!aceptoBases || !aceptoBases.checked) {
        alertaValidacionPago('Debes aceptar las bases del concurso para continuar.');
        return;
    }
    const fd = new FormData();
    fd.append('metodo', pagoModal.metodo);
    fd.append('acepto_bases', '1');
    fd.append('referencia', pagoModal.referenciaDatos);
    fd.append('monto_recibido', pagoModal.montoPagado);
    fd.append('fecha_pago', pagoModal.fechaPago);
    const banco = bancoOrigenPago();
    if (banco) fd.append('banco_origen', banco);
    if (pagoModal.telefono) fd.append('telefono_origen', pagoModal.telefono);
    if (pagoModal.cuenta) fd.append('cuenta_origen', pagoModal.cuenta);
    fd.append('comprobante', archivo);
    pagoModal.enviando = true;
    const textoOriginal = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Finalizando…'; }
    if (msg) setMsg(msg, '', '');
    mostrarOverlayVerificandoPago();
    const inicio = Date.now();
    try {
        const res = await subirFormData('/comcons/' + encodeURIComponent(String(pagoModal.id)) + '/inscripciones', fd);
        if (!pagoModal) return;
        const espera = Math.max(0, 1500 - (Date.now() - inicio));
        if (espera > 0) await new Promise((r) => setTimeout(r, espera));
        if (!pagoModal) return;
        pagoModal.enviando = false;
        quitarOverlayVerificandoPago();
        pagoModal.exito = true;
        pagoModal.respuesta = res;
        pagoModal.referencia = pagoModal.referenciaDatos;
        pagoModal.paso = 'exito';
        renderPasoPago();
    } catch (err) {
        pagoModal.enviando = false;
        quitarOverlayVerificandoPago();
        alertaValidacionPago(mensajeError(err, 'No se pudo enviar el comprobante.'), 'error');
        if (btn) { btn.disabled = false; btn.textContent = textoOriginal || 'Finalizar'; }
    }
}

async function abrirModalPagoConcurso(id) {
    const origen = (vista === 'detalle' && Number(concursoActualId) === Number(id)) ? 'detalle' : 'lista';
    crearModalPagoBase();
    pagoModal = {
        id, origen, paso: 'metodo', metodo: null, banco: null, bancoOtro: '', telefono: '', telefonoNacional: '', cuenta: '',
        referenciaDatos: '', montoPagado: '', fechaPago: '', fechaCalendarioMes: '',
        comcon: null, metodos: {}, tasa: 0, exito: false, respuesta: null, procesando: false, enviando: false,
        procesoTimer: null, previewUrl: null, referencia: ''
    };
    renderModalCargando();
    try {
        const [resC, resM, tasa] = await Promise.all([
            apiRequest('/comcons/' + encodeURIComponent(String(id))),
            apiRequest('/comcons/metodos-pago').catch(() => null),
            cargarTasaBcv().catch(() => tasaBcvCache)
        ]);
        if (!pagoModal) return;
        if (!resC || !resC.success || !resC.comcon) throw new Error('No se pudo cargar el concurso.');
        pagoModal.comcon = resC.comcon;
        pagoModal.metodos = (resM && resM.success && resM.metodos) ? resM.metodos : {};
        const live = Number(tasa && (tasa.valor != null ? tasa.valor : tasa.tasa));
        const manual = Number(pagoModal.metodos.tasa_ves_por_usd || 0);
        pagoModal.tasa = live > 0 ? live : (manual > 0 ? manual : 0);
        renderPasoPago();
    } catch (e) {
        if (!pagoModal) return;
        renderModalError(e);
    }
}

// ============================================
// ESTADO DEL PAGO DEL ARTISTA (modal de consulta)
// ============================================
function normalizarInscripcionEstado(res) {
    const i = (res && res.inscripcion) || {};
    const p = i.pago || {};
    return {
        estado: i.estado || '',
        motivo_rechazo: i.motivo_rechazo || '',
        obra: i.obra || null,
        fecha_pago_enviado: i.fecha_pago_enviado || '',
        fecha_pago_confirmado: i.fecha_pago_confirmado || '',
        fecha_obra_enviada: i.fecha_obra_enviada || '',
        pago_estado: p.estado || '',
        metodo: p.metodo || '',
        referencia: p.referencia || '',
        monto_recibido: p.monto_recibido || '',
        moneda: p.moneda || '',
        tasa_cambio: p.tasa_cambio || null,
        monto_usd_centavos: p.monto_usd_centavos || 0,
        banco_origen: p.banco_origen || '',
        telefono_origen: p.telefono_origen || '',
        cuenta_origen: p.cuenta_origen || '',
        fecha_pago_real: p.fecha_pago_real || '',
        comprobante_url: p.comprobante_url || '',
        pago_creado_en: p.created_at || '',
        reembolsado_en: p.reembolsado_en || '',
        reembolso_referencia: p.reembolso_referencia || ''
    };
}

function fechaPagoRealEstadoTexto(valor) {
    if (!valor) return '—';
    const s = String(valor);
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return formatearFechaPagoDia(s.slice(0, 10));
    return formatearFecha(s);
}

function montoPagadoEstadoTexto(ins) {
    if (ins.monto_recibido) {
        const moneda = ins.moneda === 'VES' ? 'Bs' : (ins.moneda || '');
        return String(ins.monto_recibido) + (moneda ? ' ' + moneda : '');
    }
    if (ins.monto_usd_centavos) return formatearUSD(ins.monto_usd_centavos);
    return '—';
}

function detalleEstadoPagoInfo(ins, concom) {
    const svg = (inner) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
    const check = svg('<polyline points="20 6 9 17 4 12"></polyline>');
    switch (String(ins.estado || '')) {
        case 'pendiente_pago':
            return {
                chip: 'En verificación',
                titulo: 'Tu pago está en verificación',
                texto: 'Estamos revisando los datos que enviaste. El estado cambiará cuando el administrador confirme que todo coincide.',
                icono: iconoVerificacionPagoHTML(),
                clase: 'verificacion'
            };
        case 'pago_confirmado':
            return {
                chip: 'Pago confirmado',
                titulo: '¡Pago confirmado!',
                texto: (concom && concom.inscripcion_abierta)
                    ? 'Tu pago fue verificado. Ya puedes subir tu obra del concurso.'
                    : 'Tu pago fue verificado y tu plaza está reservada. Podrás subir tu obra cuando abra el concurso.',
                icono: check,
                clase: 'confirmado'
            };
        case 'completa':
            return {
                chip: 'Participando',
                titulo: 'Estás participando',
                texto: 'Tu obra ya fue enviada al concurso. Puedes revisar el detalle del concurso para seguir el proceso.',
                icono: check,
                clase: 'confirmado'
            };
        case 'rechazada':
            return {
                chip: 'Pago rechazado',
                titulo: 'No pudimos verificar tu pago',
                texto: 'El administrador revisó tu comprobante y no coincidió con los datos enviados. Si las inscripciones siguen abiertas, puedes enviar un nuevo comprobante.',
                icono: svg('<path d="M18 6 6 18"></path><path d="m6 6 12 12"></path>'),
                clase: 'rechazado'
            };
        case 'reembolsada':
            return {
                chip: 'Reembolsado',
                titulo: 'Pago reembolsado',
                texto: 'El concurso fue cancelado y tu pago fue reembolsado.',
                icono: svg('<path d="M3 12a9 9 0 1 0 3-6.7"></path><path d="M3 4v5h5"></path>'),
                clase: 'reembolsado'
            };
        case 'finalista':
            return {
                chip: 'Finalista',
                titulo: '¡Eres finalista!',
                texto: 'Tu obra pasó a la etapa final del concurso.',
                icono: svg('<path d="m12 3 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.2l5.9-.8z"></path>'),
                clase: 'confirmado'
            };
        case 'ganadora':
            return {
                chip: 'Ganadora',
                titulo: '¡Felicidades!',
                texto: 'Tu obra fue seleccionada como ganadora del concurso.',
                icono: svg('<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"></path><path d="M7 5H4v2a3 3 0 0 0 3 3M17 5h3v2a3 3 0 0 1-3 3"></path>'),
                clase: 'ganadora'
            };
        default:
            return {
                chip: estadoInscripcionEtiqueta(ins.estado),
                titulo: 'Estado de tu inscripción',
                texto: '',
                icono: check,
                clase: 'confirmado'
            };
    }
}

function htmlEstadoPago(concom, ins) {
    const det = detalleEstadoPagoInfo(ins, concom);
    const filas = [];
    if (ins.metodo) filas.push(['Método de pago', metodoEtiqueta(ins.metodo)]);
    if (ins.banco_origen) filas.push(['Banco origen', ins.banco_origen]);
    if (ins.telefono_origen) filas.push(['Teléfono origen', ins.telefono_origen]);
    if (ins.cuenta_origen) filas.push([ins.metodo === 'binance' ? 'ID / correo Binance' : (ins.metodo === 'paypal' ? 'Correo PayPal' : 'Cuenta origen'), ins.cuenta_origen]);
    if (ins.referencia) filas.push(['Número de referencia', ins.referencia]);
    if (ins.monto_recibido || ins.monto_usd_centavos) filas.push(['Monto pagado', montoPagadoEstadoTexto(ins)]);
    if (ins.fecha_pago_real) filas.push(['Fecha del pago', fechaPagoRealEstadoTexto(ins.fecha_pago_real)]);
    const filasHtml = filas.map(([label, valor]) => `
        <div class="comcons-pago-dato">
            <span class="comcons-pago-dato-label">${escapeHtml(label)}</span>
            <strong class="comcons-pago-dato-valor">${escapeHtml(valor || '—')}</strong>
        </div>`).join('');
    const motivo = ins.estado === 'rechazada' && ins.motivo_rechazo
        ? `<div class="comcons-aviso error">Motivo: ${escapeHtml(ins.motivo_rechazo)}</div>`
        : '';
    const reembolso = ins.estado === 'reembolsada'
        ? `<div class="comcons-aviso info">${ins.reembolsado_en
            ? 'Reembolsado el ' + escapeHtml(formatearFechaHora(ins.reembolsado_en)) + (ins.reembolso_referencia ? ' · Ref. ' + escapeHtml(ins.reembolso_referencia) : '')
            : 'Tu reembolso está siendo procesado.'}</div>`
        : '';
    const comprobante = ins.comprobante_url
        ? `<div class="comcons-estado-bloque">
                <div class="comcons-estado-bloque-head"><strong>Comprobante</strong></div>
                <a class="comcons-estado-comprobante" href="${escapeHtml(String(ins.comprobante_url))}" target="_blank" rel="noopener">
                    <img src="${escapeHtml(imgUrl(ins.comprobante_url, 600))}" alt="Comprobante de pago" loading="lazy">
                    <span>Ver comprobante</span>
                </a>
            </div>`
        : '';
    const enviado = ins.pago_creado_en
        ? `<p class="comcons-estado-nota">Pago enviado el ${escapeHtml(formatearFechaHora(ins.pago_creado_en))}</p>`
        : '';
    const pagoDisponible = !!(concom && (concom.inscripcion_abierta || concom.preinscripcion_abierta));
    let accionPrincipal = '';
    if (ins.estado === 'pago_confirmado') {
        const texto = (concom && concom.inscripcion_abierta) ? 'Subir mi obra' : 'Ver concurso';
        accionPrincipal = `<button type="button" class="comcons-btn comcons-btn-primario comcons-pago-btn" data-comcons-estado-accion="detalle">${texto}</button>`;
    } else if (ins.estado === 'rechazada' && pagoDisponible) {
        accionPrincipal = '<button type="button" class="comcons-btn comcons-btn-primario comcons-pago-btn" data-comcons-estado-accion="reintentar">Enviar nuevo comprobante</button>';
    } else if (['completa', 'finalista', 'ganadora'].includes(ins.estado)) {
        accionPrincipal = '<button type="button" class="comcons-btn comcons-btn-primario comcons-pago-btn" data-comcons-estado-accion="detalle">Ver concurso</button>';
    }
    const footer = accionPrincipal
        ? `<div class="comcons-pago-footer comcons-pago-footer-doble">
                <button type="button" class="comcons-btn comcons-btn-secundario" data-comcons-estado-accion="cerrar">Cerrar</button>
                ${accionPrincipal}
            </div>`
        : `<div class="comcons-pago-footer">
                <button type="button" class="comcons-btn comcons-btn-primario comcons-pago-btn" data-comcons-estado-accion="cerrar">Cerrar</button>
            </div>`;
    return `
        <div class="comcons-estado-hero comcons-estado-${det.clase}">
            <div class="comcons-estado-icono" aria-hidden="true">${det.icono}</div>
            <span class="comcons-estado-chip">${escapeHtml(det.chip)}</span>
            <h3 class="comcons-pago-titulo" id="comcons-estado-titulo">${escapeHtml(det.titulo)}</h3>
            <p class="comcons-pago-sub">${escapeHtml(det.texto)}</p>
        </div>
        ${motivo}${reembolso}
        <div class="comcons-estado-bloque">
            <div class="comcons-estado-bloque-head">
                <strong>Datos de tu pago</strong>
                <button type="button" class="comcons-estado-actualizar" data-comcons-estado-actualizar>Actualizar estado</button>
            </div>
            ${filasHtml ? `<div class="comcons-pago-datos">${filasHtml}</div>` : '<p class="comcons-ayuda">No hay datos de pago registrados.</p>'}
        </div>
        ${comprobante}
        ${enviado}
        ${footer}`;
}

function renderEstadoCargando(overlay) {
    const body = overlay && overlay.querySelector('#comcons-estado-cuerpo');
    if (body) body.innerHTML = '<div class="comcons-pago-cargando"><span class="comcons-pago-spinner" aria-hidden="true"></span><span>Cargando estado de tu pago…</span></div>';
}

function renderEstadoError(mensaje, overlay) {
    const body = overlay && overlay.querySelector('#comcons-estado-cuerpo');
    if (!body) return;
    body.innerHTML = `<div class="comcons-pago-error">
        <div class="comcons-pago-error-icono" aria-hidden="true">!</div>
        <h3 class="comcons-pago-titulo">No pudimos cargar tu estado</h3>
        <div class="comcons-aviso error">${escapeHtml(mensaje || 'Intenta nuevamente en unos minutos.')}</div>
        <div class="comcons-pago-footer comcons-pago-footer-doble">
            <button type="button" class="comcons-btn comcons-btn-secundario" data-comcons-estado-accion="cerrar">Cerrar</button>
            <button type="button" class="comcons-btn comcons-btn-primario comcons-pago-btn" data-comcons-estado-reintentar>Reintentar</button>
        </div>
    </div>`;
}

function cerrarEstadoModal(skipRefresh) {
    const modal = estadoModal;
    if (!modal) return;
    estadoModal = null;
    if (estadoModalKeyHandler) {
        document.removeEventListener('keydown', estadoModalKeyHandler);
        estadoModalKeyHandler = null;
    }
    const overlay = modal.overlay;
    if (overlay) {
        overlay.classList.add('saliendo');
        setTimeout(() => { overlay.remove(); }, 220);
    }
    if (!document.getElementById('comcons-pago-overlay')) {
        document.body.classList.remove('comcons-modal-abierto');
    }
    if (!skipRefresh && modal.cambio && vista === 'lista') {
        const seccion = document.getElementById('comcons');
        if (seccion && !seccion.classList.contains('hidden')) renderLista();
    }
}

function crearEstadoModalBase() {
    const existente = document.getElementById('comcons-estado-overlay');
    if (existente) existente.remove();
    const overlay = document.createElement('div');
    overlay.id = 'comcons-estado-overlay';
    overlay.className = 'comcons-pago-overlay comcons-estado-overlay';
    overlay.innerHTML = `
        <div class="comcons-pago-sheet" role="dialog" aria-modal="true" aria-labelledby="comcons-estado-titulo">
            <div class="comcons-pago-top">
                <span class="comcons-pago-paso">Estado de tu pago</span>
                <div class="comcons-pago-acciones-top">
                    <button type="button" class="comcons-pago-cerrar" id="comcons-estado-cerrar" aria-label="Cerrar">
                        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>
                    </button>
                </div>
            </div>
            <div class="comcons-pago-cuerpo comcons-estado-cuerpo" id="comcons-estado-cuerpo"></div>
        </div>`;
    document.body.appendChild(overlay);
    document.body.classList.add('comcons-modal-abierto');
    overlay.addEventListener('click', (ev) => {
        if (ev.target === overlay) { cerrarEstadoModal(); return; }
        const t = ev.target instanceof Element ? ev.target : null;
        if (!t) return;
        if (t.closest('#comcons-estado-cerrar') || t.closest('[data-comcons-estado-accion="cerrar"]')) {
            cerrarEstadoModal();
            return;
        }
        if (t.closest('[data-comcons-estado-actualizar]') || t.closest('[data-comcons-estado-reintentar]')) {
            if (!estadoModal) return;
            renderEstadoCargando(overlay);
            cargarEstadoPagoModal(estadoModal.id, overlay, true);
            return;
        }
        const accion = t.closest('[data-comcons-estado-accion]');
        if (accion && estadoModal) {
            const tipo = accion.getAttribute('data-comcons-estado-accion');
            const id = estadoModal.id;
            if (tipo === 'detalle') {
                cerrarEstadoModal(true);
                vista = 'detalle';
                concursoActualId = id;
                renderDetalle(id, { enfoque: 'inscripcion' });
                return;
            }
            if (tipo === 'reintentar') {
                cerrarEstadoModal(true);
                abrirModalPagoConcurso(id);
                return;
            }
        }
    });
    estadoModalKeyHandler = (ev) => {
        if (ev.key === 'Escape' && estadoModal) cerrarEstadoModal();
    };
    document.addEventListener('keydown', estadoModalKeyHandler);
    return overlay;
}

async function cargarEstadoPagoModal(id, overlay, esRefresco) {
    try {
        const res = await apiRequest('/comcons/' + encodeURIComponent(String(id)) + '/mi-inscripcion');
        if (!estadoModal || estadoModal.overlay !== overlay) return;
        if (!res || !res.success) throw new Error('No se pudo cargar el estado de tu pago.');
        if (!res.inscripcion) {
            renderEstadoError('No encontramos una inscripción tuya en este concurso.', overlay);
            return;
        }
        const ins = normalizarInscripcionEstado(res);
        const concom = res.comcon || {};
        const prev = estadoModal.ins ? estadoModal.ins.estado : null;
        const cached = miInscripcionesPorComcon[String(id)];
        if ((prev !== null && prev !== ins.estado) || (cached && cached.estado && cached.estado !== ins.estado)) {
            estadoModal.cambio = true;
        }
        miInscripcionesPorComcon[String(id)] = { ...(cached || {}), estado: ins.estado };
        estadoModal.comcon = concom;
        estadoModal.ins = ins;
        const body = overlay.querySelector('#comcons-estado-cuerpo');
        if (body) {
            body.innerHTML = htmlEstadoPago(concom, ins);
            body.scrollTop = 0;
        }
    } catch (e) {
        if (!estadoModal || estadoModal.overlay !== overlay) return;
        renderEstadoError(mensajeError(e, 'No se pudo cargar el estado de tu pago.'), overlay);
    }
}

function abrirEstadoPagoModal(id) {
    if (estadoModal && Number(estadoModal.id) === Number(id)) return;
    if (estadoModal) cerrarEstadoModal(true);
    const overlay = crearEstadoModalBase();
    estadoModal = { id, overlay, comcon: null, ins: null, cambio: false };
    renderEstadoCargando(overlay);
    cargarEstadoPagoModal(id, overlay, false);
}

// ============================================
// NAVEGACIÓN / EVENTOS
// ============================================
async function abrirPanelAdmin() {
    if (!(await verificarAdmin())) return;
    adminEs = true;
    if (vista === 'admin') return;
    cancelarPreloaderComcons();
    const actual = encontrarSeccionActual();
    adminRetorno = {
        seccion: actual ? actual.id : 'comcons',
        vista: vista === 'admin' ? 'lista' : vista,
        concursoId: concursoActualId
    };
    vista = 'admin';
    adminPestana = 'concursos';
    if (actual && actual.id !== 'comcons') {
        // Marcar el icono como flecha ANTES de cambiar de sección (switchSection
        // sincroniza los iconos del header de forma síncrona).
        actualizarBotonAdmin();
        cambiarSeccion('comcons');
        return;
    }
    renderAdmin();
}

async function volverDesdePanelAdmin() {
    if (vista !== 'admin') return;
    // Si hay un formulario de crear/editar abierto, "atrás" vuelve a los
    // acordeones del panel, no a la lista pública de tarjetas.
    if (cerrarFormularioAdmin()) return;
    const ret = adminRetorno || { seccion: 'comcons', vista: 'lista', concursoId: null };
    adminRetorno = null;
    document.body.classList.remove('comcons-admin-abierto');
    const actual = encontrarSeccionActual();
    const actualId = actual ? actual.id : null;
    // Restaurar el estado de Comcons que había antes de abrir el panel.
    vista = (ret.vista === 'detalle' && ret.concursoId) ? 'detalle' : 'lista';
    concursoActualId = vista === 'detalle' ? ret.concursoId : null;
    if (ret.seccion && ret.seccion !== 'comcons' && ret.seccion !== actualId) {
        cambiarSeccion(ret.seccion);
        return;
    }
    if (actualId !== 'comcons') {
        cambiarSeccion('comcons');
        return;
    }
    if (vista === 'detalle' && concursoActualId) await renderDetalle(concursoActualId);
    else await renderLista();
}

function cargarSegunVista() {
    if (vista === 'admin') {
        if (!adminEs) { vista = 'lista'; renderLista(); return; }
        renderAdmin();
    } else if (vista === 'detalle' && concursoActualId) {
        renderDetalle(concursoActualId);
    } else {
        renderLista();
    }
}

function mostrarAvisoComconApp(detalle) {
    const d = detalle || {};
    const id = Number(d.id || 0);
    const estado = String(d.estado || '');
    const esRechazo = estado === 'rechazado';
    const titulo = d.titulo || (esRechazo ? 'Pago rechazado' : 'Pago verificado');
    const cuerpo = d.cuerpo || (esRechazo
        ? 'Revisa el motivo en Comcons y reintenta tu pago.'
        : 'Tu pago fue verificado. Toca para acceder al concurso.');
    const prev = document.getElementById('comcon-aviso-app');
    if (prev) prev.remove();
    const icono = esRechazo
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>';
    const div = document.createElement('div');
    div.id = 'comcon-aviso-app';
    div.className = 'comcon-aviso-app' + (esRechazo ? ' rechazado' : '');
    div.setAttribute('role', 'alert');
    div.innerHTML = `
        <span class="comcon-aviso-app-icono" aria-hidden="true">${icono}</span>
        <div class="comcon-aviso-app-copy">
            <strong>${escapeHtml(titulo)}</strong>
            <span>${escapeHtml(cuerpo)}</span>
        </div>
        <button type="button" class="comcon-aviso-app-accion">Ver en Comcons</button>
        <button type="button" class="comcon-aviso-app-cerrar" aria-label="Cerrar aviso">✕</button>`;
    document.body.appendChild(div);
    let timer = setTimeout(() => { if (div.parentElement) div.remove(); }, 12000);
    const cerrar = () => { clearTimeout(timer); if (div.parentElement) div.remove(); };
    div.querySelector('.comcon-aviso-app-cerrar').addEventListener('click', cerrar);
    div.querySelector('.comcon-aviso-app-accion').addEventListener('click', () => {
        cerrar();
        if (id) abrirConcomDesdeNotificacion(id, estado);
        else {
            const seccion = document.getElementById('comcons');
            cambiarSeccion('comcons');
            if (seccion) seccion.classList.remove('hidden');
        }
    });
}

async function abrirConcomDesdeNotificacion(id, estado) {
    const cid = Number(id || 0);
    if (!cid) return;
    const seccion = document.getElementById('comcons');
    const visible = seccion && !seccion.classList.contains('hidden');
    if (!visible) {
        vista = 'lista';
        concursoActualId = null;
        cambiarSeccion('comcons');
        cancelarPreloaderComcons();
    } else {
        document.body.classList.remove('comcons-admin-abierto');
        actualizarBotonAdmin();
    }
    if (String(estado || '') === 'verificado') {
        vista = 'detalle';
        concursoActualId = cid;
        cancelarPreloaderComcons();
        await renderDetalle(cid);
        return;
    }
    vista = 'lista';
    concursoActualId = null;
    cancelarPreloaderComcons();
    renderLista();
    abrirEstadoPagoModal(cid);
}

function procesarComconDesdeUrl() {
    try {
        const url = new URL(window.location.href);
        const id = Number(url.searchParams.get('comcon') || 0);
        if (!id) return;
        const estado = url.searchParams.get('estado') || '';
        url.searchParams.delete('comcon');
        url.searchParams.delete('estado');
        const limpia = url.pathname + (url.search ? url.search : '') + (url.hash || '');
        try { window.history.replaceState({}, '', limpia); } catch (e) { /* noop */ }
        setTimeout(() => abrirConcomDesdeNotificacion(id, estado), 0);
    } catch (e) { /* noop */ }
}

let adminAyudaLarga = null;
let adminAyudaOcultarTimer = null;
let adminAyudaSuprimirClick = false;

function cerrarAyudaAdminFlotante() {
    if (adminAyudaOcultarTimer) { clearTimeout(adminAyudaOcultarTimer); adminAyudaOcultarTimer = null; }
    const el = document.getElementById('comcons-admin-ayuda-flotante');
    if (el) el.remove();
}

function mostrarAyudaAdminFlotante(btn) {
    if (!btn) return;
    cerrarAyudaAdminFlotante();
    const titulo = btn.getAttribute('data-ayuda-titulo') || btn.getAttribute('title') || btn.getAttribute('aria-label') || 'Acción';
    const descripcion = btn.getAttribute('data-ayuda') || '';
    const iconoSvg = btn.querySelector('svg');
    const el = document.createElement('div');
    el.id = 'comcons-admin-ayuda-flotante';
    el.className = 'comcons-admin-ayuda-flotante';
    el.setAttribute('role', 'tooltip');
    el.innerHTML = `
        <span class="comcons-admin-ayuda-icono" aria-hidden="true">${iconoSvg ? iconoSvg.outerHTML : ''}</span>
        <div class="comcons-admin-ayuda-texto">
            <strong>${escapeHtml(titulo)}</strong>
            <p>${escapeHtml(descripcion)}</p>
        </div>`;
    document.body.appendChild(el);
}

function conectarAyudaLargaAdmin() {
    document.addEventListener('click', (ev) => {
        if (!adminAyudaSuprimirClick) return;
        adminAyudaSuprimirClick = false;
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
    }, true);

    document.addEventListener('pointerdown', (ev) => {
        const t = ev.target instanceof Element ? ev.target.closest('[data-ayuda]') : null;
        if (!t) {
            cerrarAyudaAdminFlotante();
            return;
        }
        if (ev.pointerType === 'mouse' && ev.button !== 0) return;
        cerrarAyudaAdminFlotante();
        if (adminAyudaLarga) clearTimeout(adminAyudaLarga.timer);
        const estado = { boton: t, x: ev.clientX, y: ev.clientY, largo: false, timer: null };
        adminAyudaLarga = estado;
        estado.timer = setTimeout(() => {
            if (adminAyudaLarga !== estado) return;
            estado.largo = true;
            adminAyudaSuprimirClick = true;
            mostrarAyudaAdminFlotante(t);
            try { if (navigator.vibrate) navigator.vibrate(8); } catch (e) { /* noop */ }
        }, 480);
    }, { passive: true });

    document.addEventListener('pointermove', (ev) => {
        if (!adminAyudaLarga) return;
        if (Math.abs(ev.clientX - adminAyudaLarga.x) > 10 || Math.abs(ev.clientY - adminAyudaLarga.y) > 10) {
            clearTimeout(adminAyudaLarga.timer);
            adminAyudaLarga = null;
        }
    }, { passive: true });

    const terminarPulsacion = () => {
        if (!adminAyudaLarga) return;
        clearTimeout(adminAyudaLarga.timer);
        const fueLargo = adminAyudaLarga.largo;
        adminAyudaLarga = null;
        if (fueLargo) {
            if (adminAyudaOcultarTimer) clearTimeout(adminAyudaOcultarTimer);
            adminAyudaOcultarTimer = setTimeout(() => {
                adminAyudaOcultarTimer = null;
                cerrarAyudaAdminFlotante();
            }, 4500);
            setTimeout(() => { adminAyudaSuprimirClick = false; }, 550);
        }
    };
    document.addEventListener('pointerup', terminarPulsacion, { passive: true });
    document.addEventListener('pointercancel', terminarPulsacion, { passive: true });

    document.addEventListener('contextmenu', (ev) => {
        const t = ev.target instanceof Element ? ev.target.closest('[data-ayuda]') : null;
        if (t) ev.preventDefault();
    });
}

export function setupComcons() {
    if (inicializado) return;
    inicializado = true;
    adminEs = !!(artistaActual && artistaActual.es_admin);
    conectarAyudaLargaAdmin();

    let resizeTabsRaf = null;
    window.addEventListener('resize', () => {
        if (resizeTabsRaf) cancelAnimationFrame(resizeTabsRaf);
        resizeTabsRaf = requestAnimationFrame(() => {
            resizeTabsRaf = null;
            posicionarIndicadorTabComcons(false);
        });
    }, { passive: true });

    // El icono del header solo debe existir para admins; si se navega fuera
    // de Comcons estando en el panel, se cierra el estado de admin para que
    // el icono no se quede en modo flecha.
    document.addEventListener('seccion-cambiada', (ev) => {
        const seccion = ev && ev.detail ? ev.detail.seccion : null;
        if (seccion === 'comcons') {
            // Reconfirmar es_admin al entrar (por si la sesión se reanudó con
            // localStorage antiguo): el icono del header debe aparecer ya.
            verificarAdmin().then(() => actualizarBotonAdmin());
            if (vista === 'admin') {
                // Abrir el panel admin desde el icono del header no debe esperar
                // el preloader: se muestra directo.
                cancelarPreloaderComcons();
                cargarSegunVista();
            } else {
                // Al entrar a Comcons se ve el preloader de 3 s con el brillo.
                mostrarPreloaderComcons();
            }
            return;
        }
        cancelarPreloaderComcons();
        marcarModoCarruselComcons(false);
        if (vista === 'admin') {
            vista = 'lista';
            concursoActualId = null;
            adminRetorno = null;
            document.body.classList.remove('comcons-admin-abierto');
            actualizarVisibilidadIconosHeader(encontrarSeccionActual());
        }
    });

    document.addEventListener('perfil:comcons', (ev) => {
        const detalle = (ev && ev.detail) || {};
        renderPerfilComcons(detalle.contenedor, detalle.autorId);
    });

    // Si el perfil confirma/actualiza es_admin, refrescar el icono del header.
    document.addEventListener('admin-estado-cambiado', () => {
        adminEs = !!(artistaActual && artistaActual.es_admin);
        adminChequeado = true;
        actualizarBotonAdmin();
    });

    // Icono del panel admin en el header (junto a la campana).
    const headerAdminBtn = document.getElementById('btn-admin-panel');
    if (headerAdminBtn) {
        headerAdminBtn.addEventListener('click', () => {
            if (vista === 'admin') volverDesdePanelAdmin();
            else abrirPanelAdmin();
        });
    }

    document.addEventListener('click', (ev) => {
        const target = ev.target instanceof Element ? ev.target : null;
        if (!target) return;
        const ir = target.closest('[data-comcons-ir]');
        if (ir) {
            ev.preventDefault();
            const id = Number(ir.getAttribute('data-comcons-ir'));
            if (id) irAConcurso(id);
            return;
        }
        const estadoBtn = target.closest('[data-comcons-estado]');
        if (estadoBtn) {
            ev.preventDefault();
            const id = Number(estadoBtn.getAttribute('data-comcons-estado'));
            if (id) abrirEstadoPagoModal(id);
            return;
        }
        const pagoBtn = target.closest('[data-comcons-pago]');
        if (pagoBtn) {
            ev.preventDefault();
            const id = Number(pagoBtn.getAttribute('data-comcons-pago'));
            if (id) abrirModalPagoConcurso(id);
            return;
        }
        const descLink = target.closest('[data-comcons-descripcion]');
        if (descLink) {
            ev.preventDefault();
            const id = Number(descLink.getAttribute('data-comcons-descripcion'));
            if (id) abrirModalDescripcionConcurso(id);
            return;
        }
        const verComprobanteAdmin = target.closest('[data-admin-ver-comprobante]');
        if (verComprobanteAdmin) {
            ev.preventDefault();
            abrirVisorComprobanteAdmin(
                verComprobanteAdmin.getAttribute('data-url') || '',
                verComprobanteAdmin.getAttribute('data-titulo') || 'Comprobante de pago'
            );
            return;
        }
        const bases = target.closest('[data-comcons-bases]');
        if (bases) {
            ev.preventDefault();
            const id = Number(bases.getAttribute('data-comcons-bases'));
            if (id) abrirBasesPublicasConcurso(id);
            return;
        }
        const aportar = target.closest('[data-comcons-aportar]');
        if (aportar) {
            ev.preventDefault();
            const id = Number(aportar.getAttribute('data-comcons-aportar'));
            if (id) abrirModalAporteConcurso(id);
            return;
        }
        const verDonantes = target.closest('[data-comcons-ver-donantes]');
        if (verDonantes) {
            ev.preventDefault();
            const id = Number(verDonantes.getAttribute('data-comcons-ver-donantes'));
            if (id) abrirAgradecimientosConcurso(id);
            return;
        }
        const ver = target.closest('[data-comcons-ver]');
        if (ver) {
            ev.preventDefault();
            const id = Number(ver.getAttribute('data-comcons-ver'));
            if (id) {
                vista = 'detalle';
                concursoActualId = id;
                renderDetalle(id);
            }
            return;
        }
        const volver = target.closest('[data-comcons-volver]');
        if (volver) {
            ev.preventDefault();
            vista = 'lista';
            concursoActualId = null;
            renderLista();
            return;
        }
        const adminTab = target.closest('[data-admin-tab]');
        if (adminTab) {
            ev.preventDefault();
            adminPestana = adminTab.getAttribute('data-admin-tab') || 'concursos';
            if (vista === 'admin') renderAdmin();
            return;
        }
        const filtro = target.closest('[data-comcons-filtro]');
        if (filtro) {
            ev.preventDefault();
            const nuevaFase = filtro.getAttribute('data-comcons-filtro') || 'todos';
            if (nuevaFase === filtroFase) return;
            filtroFase = nuevaFase;
            const tabsBar = document.getElementById('comcons-tabs');
            if (tabsBar) {
                const tabDestino = tabsBar.querySelector(`.comcons-tab[data-comcons-filtro="${nuevaFase}"]`);
                tabsBar.querySelectorAll('.comcons-tab').forEach((b) => {
                    const activo = b === tabDestino;
                    b.classList.toggle('activo', activo);
                    b.setAttribute('aria-pressed', activo ? 'true' : 'false');
                });
            }
            posicionarIndicadorTabComcons(true);
            renderLista({ conservarTabs: true });
            return;
        }
        const obra = target.closest('[data-comcons-obra]');
        if (obra) {
            ev.preventDefault();
            const id = obra.getAttribute('data-comcons-obra');
            if (id && typeof window.abrirObraDesdePerfil === 'function') {
                window.abrirObraDesdePerfil(id);
            }
            return;
        }
    });

    window.addEventListener('comcon-abrir', (ev) => {
        const det = (ev && ev.detail) || {};
        if (det.id) abrirConcomDesdeNotificacion(det.id, det.estado || '');
    });
    window.addEventListener('comcon-notificacion', (ev) => {
        mostrarAvisoComconApp((ev && ev.detail) || {});
    });
    window.__comconAbrirDesdePush = abrirConcomDesdeNotificacion;
    if (window.__comconPendiente) {
        const pendiente = window.__comconPendiente;
        window.__comconPendiente = null;
        if (pendiente && pendiente.id) {
            setTimeout(() => abrirConcomDesdeNotificacion(pendiente.id, pendiente.estado || ''), 0);
        }
    }
    procesarComconDesdeUrl();

    // Sincronizar el icono del header con la sección visible en este momento.
    actualizarBotonAdmin();
}
