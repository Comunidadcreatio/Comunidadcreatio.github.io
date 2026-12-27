// @ts-check
// js/galeria.js
import { API_BASE_URL, apiRequest } from './config.js?v=29a6813d18';
import { artistaActual } from './auth.js?v=00ee6a34fb';
import { escapeHtml, debugLog, cloudinaryUrl, renderText, safeImgUrl, normalizarTexto, decodeHTMLEntities, decodificarObra, srcsetCloudinary } from './utils.js?v=6fc6bda81b';
import { abrirComentarios } from './comentarios.js?v=bc02e6745a';
import { bloquearFondo, liberarFondo, activarGuardiaGesto, desactivarGuardiaGesto } from './bloqueo-fondo.js?v=4464d46b67';
import { registrarOverlay } from './overlays.js?v=b94e8d4301';

// ============================================================
// El modal de descripción no debe dejar scrollear NADA mientras está abierto.
// ------------------------------------------------------------
// Se OBSERVA el atributo `class` del modal en vez de tocar cada sitio que lo
// abre o lo cierra: hoy lo hacen galeria.js y main.js, y así el bloqueo sigue
// funcionando aunque mañana se añada otro.
//
// CONGELAR el contenedor NO bastaba: el modal es `pointer-events: none` a
// propósito, así que los toques fuera de la imagen pasan a la tarjeta de detrás
// y el dedo puede arrastrar ahí. Por eso además se BLOQUEA EL GESTO
// (touchmove + preventDefault), que no depende de saber qué elemento scrollea.
// ============================================================
let modalVigilado = false;
function vigilarModalDetalles() {
    if (modalVigilado) return;
    const modal = document.getElementById('modal-detalles-cavent');
    if (!modal) return;
    modalVigilado = true;
    const aplicar = () => {
        if (modal.classList.contains('hidden')) {
            liberarFondo('descripcion');
            desactivarGuardiaGesto();
        } else {
            bloquearFondo('descripcion');
            // .detalle-scroll SÍ debe poder scrollear si la descripción es larga.
            activarGuardiaGesto('.detalle-scroll');
        }
    };
    new MutationObserver(aplicar).observe(modal, { attributes: true, attributeFilter: ['class'] });
    aplicar();
}
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', vigilarModalDetalles);
} else {
    vigilarModalDetalles();
}

// Estado compartido del grid (para el carrusel de etiquetas y re-render)
let obrasGrid = [];
/** @type {HTMLElement | null} */
let gridContainerEl = null;
/** @type {{ onDetalle?: Function, onAvatarClick?: Function } | null} */
let gridCallbacks = null;
export function getObrasGrid() { return obrasGrid; }

// Filtra el grid por una o varias etiquetas (OR: el cavent debe tener
// CUALQUIERA de las seleccionadas — cada etiqueta añade más cavents).
// Acepta null, un string, un array o un Set. Vacío = mostrar todas.
// Con transición fluida: el grid se desvanece, se re-renderiza filtrado y
// vuelve a aparecer (clase .grid-filtrando en css/galeria-publica.css).
export function filtrarGridPorEtiqueta(tags) {
    if (!gridContainerEl) return;
    const onDetalle = gridCallbacks && gridCallbacks.onDetalle;
    const onAvatarClick = gridCallbacks && gridCallbacks.onAvatarClick;
    let lista = [];
    if (typeof tags === 'string') {
        lista = tags.trim() ? [tags] : [];
    } else if (tags instanceof Set) {
        lista = [...tags];
    } else if (Array.isArray(tags)) {
        lista = tags;
    }
    if (gridContainerEl._filtroTimer) clearTimeout(gridContainerEl._filtroTimer);
    gridContainerEl.classList.add('grid-filtrando');
    gridContainerEl._filtroTimer = setTimeout(() => {
        const aplicar = () => {
            if (lista.length === 0) {
                mostrarGaleria(obrasGrid, gridContainerEl, onDetalle, onAvatarClick);
                return;
            }
            const norm = lista.map(t => normalizarTexto(String(t).trim()));
            const filtradas = obrasGrid.filter(o => {
                const ets = String(o.etiquetas || '').split(',').map(e => normalizarTexto(e.trim()));
                return norm.some(t => ets.includes(t)); // OR
            });
            mostrarGaleria(filtradas, gridContainerEl, onDetalle, onAvatarClick);
        };
        aplicar();
        // Doble rAF: esperar a que el navegador pinte el grid nuevo y luego
        // quitar la clase para que el fade-in sea suave.
        requestAnimationFrame(() => requestAnimationFrame(() => {
            gridContainerEl?.classList.remove('grid-filtrando');
        }));
    }, 170); // ~duración del fade out (0.18s)
}

export async function cargarGaleria(container) {
    container.setAttribute('aria-busy', 'true');
    
    try {
        const data = await apiRequest('/obras?limit=100');
        if (data && data.success === false) {
            debugLog.error('Error al cargar galería:', data.error);
            container.innerHTML = '<p>Error al cargar las obras.</p>';
            container.setAttribute('aria-busy', 'false');
            return [];
        }
        container.setAttribute('aria-busy', 'false');
        // Los textos vienen escapados del backend (.escape()): se decodifican
        // aquí, en el punto de entrada, para que las tarjetas y las franjas
        // muestren "lienzo/bastidor" y no "lienzo&#x2F;bastidor".
        const obras = (Array.isArray(data) ? data : (data?.obras ?? data?.data ?? [])).map(decodificarObra);
        obrasGrid = obras;
        
        // Cargar likes del usuario para persistencia
        try {
            const likesData = await apiRequest('/api/artistas/mis-reacciones?tipo=like');
            if (likesData && likesData.reacciones) {
                const likedIds = new Set(likesData.reacciones.map(r => r.obra_id));
                window._likedObras = likedIds;
            }
        } catch (e) { /* silencioso */ }
        
        return obras;
    } catch (error) {
        debugLog.error("Error al cargar la galería:", error);
        container.innerHTML = '<p>Error al cargar las obras.</p>';
        container.setAttribute('aria-busy', 'false');
        return [];
    }
}

// SVG inline reutilizables
const ICON_OJO = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
const ICON_CORAZON = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>';
const ICON_COMENTARIO = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';

/**
 * Crea el HTML del carrusel de imágenes para una obra.
 * Soporta hasta 5 imágenes (imagen_url, imagen_url_1..4).
 * Acepta avatarHTML para insertarlo dentro del carrusel (posición esquina).
 */
function crearCarruselHTML(obra, overlayHTML = '') {
    // Se guardan las URLs ORIGINALES (sin transformar) para poder ofrecer varios anchos con
    // `srcset`: antes se pedía todo a 1080px aunque el hueco sea de 500.
    const urlsOriginales = [
        obra.imagen_url || obra.imagen_thumbnail_url || '',
        obra.imagen_url_1 || '',
        obra.imagen_url_2 || '',
        obra.imagen_url_3 || '',
        obra.imagen_url_4 || ''
    ].filter(url => !!url);

    const ANCHOS_CARRUSEL = [320, 480, 640, 800, 1080, 1440];
    // En móvil la tarjeta ocupa todo el ancho; en escritorio está limitada a 500px.
    const SIZES_CARRUSEL = '(max-width: 768px) 100vw, 500px';

    function crearDotsHTML(index, total) {
        return `<button class="obra-carousel-dot${index === 0 ? ' active' : ''}" data-index="${index}"></button>`;
    }

    const slides = urlsOriginales.map((url, i) => `
        <div class="obra-carousel-slide">
            <img src="${cloudinaryUrl(url)}"
                 srcset="${srcsetCloudinary(url, ANCHOS_CARRUSEL)}"
                 sizes="${SIZES_CARRUSEL}"
                 alt="Imagen ${i + 1} de obra"
                 decoding="async"
                 ${i === 0 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"'}>
        </div>
    `).join('');

    const dots = urlsOriginales.map((_, i) => crearDotsHTML(i, urlsOriginales.length)).join('');

    return `
        <div class="obra-carousel">
            <div class="obra-carousel-viewport">
                <div class="obra-carousel-track" style="transform: translateX(0%);">
                    ${slides}
                </div>
                <!-- Dots DENTRO del área de la imagen (esquina inferior izquierda) -->
                <div class="obra-carousel-dots">
                    ${dots}
                </div>
            </div>
            ${overlayHTML}
        </div>
    `;
}

/**
 * Inicializa el carrusel: dots click, swipe táctil y ratón.
 */
function initCarrusel(card) {
    const track = card.querySelector('.obra-carousel-track');
    const dots = card.querySelectorAll('.obra-carousel-dot');
    if (!track || dots.length <= 1) return;

    let currentIndex = 0;
    let startX = 0;
    let isDragging = false;
    let dragOffset = 0;

    function goTo(index) {
        if (index < 0) index = 0;
        if (index >= dots.length) index = dots.length - 1;
        currentIndex = index;
        track.style.transform = `translateX(-${currentIndex * 100}%)`;
        dots.forEach((dot, i) => {
            dot.classList.toggle('active', i === currentIndex);
        });
    }

    // Click en dots
    dots.forEach(dot => {
        dot.addEventListener('click', () => {
            goTo(parseInt(dot.dataset.index));
        });
    });

    // Soporte táctil (swipe)
    track.addEventListener('touchstart', (e) => {
        startX = e.touches[0].clientX;
        isDragging = true;
        track.style.transition = 'none';
    }, { passive: true });

    track.addEventListener('touchmove', (e) => {
        if (!isDragging) return;
        const diff = e.touches[0].clientX - startX;
        const containerWidth = track.parentElement.offsetWidth;
        dragOffset = (diff / containerWidth) * 100;
        const baseOffset = -currentIndex * 100;
        track.style.transform = `translateX(${baseOffset + dragOffset}%)`;
    }, { passive: true });

    track.addEventListener('touchend', () => {
        isDragging = false;
        track.style.transition = 'transform 0.35s ease';
        if (Math.abs(dragOffset) > 20) {
            if (dragOffset < 0 && currentIndex < dots.length - 1) {
                goTo(currentIndex + 1);
            } else if (dragOffset > 0 && currentIndex > 0) {
                goTo(currentIndex - 1);
            } else {
                goTo(currentIndex);
            }
        } else {
            goTo(currentIndex);
        }
        dragOffset = 0;
    }, { passive: true });

    // Soporte para ratón (arrastrar)
    const onMouseMove = (e) => {
        if (!isDragging) return;
        const diff = e.clientX - startX;
        const containerWidth = track.parentElement.offsetWidth;
        dragOffset = (diff / containerWidth) * 100;
        const baseOffset = -currentIndex * 100;
        track.style.transform = `translateX(${baseOffset + dragOffset}%)`;
    };

    const onMouseUp = () => {
        if (!isDragging) return;
        isDragging = false;
        track.style.transition = 'transform 0.35s ease';
        track.style.cursor = '';
        if (Math.abs(dragOffset) > 20) {
            if (dragOffset < 0 && currentIndex < dots.length - 1) {
                goTo(currentIndex + 1);
            } else if (dragOffset > 0 && currentIndex > 0) {
                goTo(currentIndex - 1);
            } else {
                goTo(currentIndex);
            }
        } else {
            goTo(currentIndex);
        }
        dragOffset = 0;
        // Limpiar listeners al soltar
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
    };

    track.addEventListener('mousedown', (e) => {
        startX = e.clientX;
        isDragging = true;
        track.style.transition = 'none';
        track.style.cursor = 'grabbing';
        e.preventDefault();
        // Adjuntar listeners solo durante el arrastre
        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
    });
}

// Texto limpio de una opción: solo la parte FUERA de los paréntesis.
// "Disponible (en venta)" → "Disponible"; "No disponible temporalmente" → igual.
function textoLimpio(valor) {
    return String(valor || '').split('(')[0].trim();
}

// Color del rectángulo de estado — UN color distinto por cada opción que el
// autor puede elegir (campo estado_obra/estado/status del backend).
// IMPORTANTE: "no disponible" se chequea ANTES que "disponible" (si no,
// "No disponible temporalmente" caería en el verde de "disponible").
function colorDeEstado(estado) {
    const e = String(estado || '').toLowerCase();
    if (e.includes('no disponible')) return '#7f8c8d';                           // gris
    if (e.includes('disponible') && e.includes('venta')) return '#2e7d32';       // verde
    if (e.includes('disponible')) return '#27ae60';                              // verde claro
    if (e.includes('reservado')) return '#e67e22';                               // naranja
    if (e.includes('vendido')) return '#c0392b';                                 // rojo
    if (e.includes('préstamo') || e.includes('prestamo')) return '#2980b9';      // azul
    if (e.includes('exhibición') || e.includes('exhibicion')) return '#8e44ad';  // morado
    if (e.includes('retirado')) return '#6d4c41';                                // marrón
    if (e.includes('inactivo')) return '#95a5a6';                                // gris claro
    return '#607d8b';                                                            // gris azulado por defecto
}

// Color de TEXTO legible sobre un fondo dado. Compara el contraste real contra
// blanco y contra negro (luminancia relativa, fórmula WCAG) y elige el mejor.
// Hace falta porque los colores de estado van del verde claro al marrón oscuro:
// con un único color de texto, la mitad de los títulos quedaría ilegible al
// rellenarse el badge.
function textoLegibleSobre(hex) {
    const h = String(hex || '').replace('#', '');
    if (h.length !== 6) return '#1a1a1a';
    const canal = (v) => {
        const c = parseInt(v, 16) / 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    const L = 0.2126 * canal(h.slice(0, 2)) + 0.7152 * canal(h.slice(2, 4)) + 0.0722 * canal(h.slice(4, 6));
    const contraBlanco = 1.05 / (L + 0.05);
    const contraNegro = (L + 0.05) / 0.05;
    // El negro es PURO a propósito: con #1a1a1a, dos de los diez colores de
    // estado (el azul #2980b9 y el gris azulado #607d8b) se quedaban en ~4.0 de
    // contraste, por debajo del mínimo legible AA (4.5). Con #000 llegan a 5.2.
    return contraBlanco >= contraNegro ? '#ffffff' : '#000000';
}

// Icono con etiqueta temporal para explicar una opción: el icono va a la
// IZQUIERDA y al tocar (o pasar el cursor) se despliega la palabra
// (p.ej. "Certificado"/"Conservación") EN EL FLUJO, empujando la información
// vecina hacia la derecha para verse completa; a los ~2.5s vuelve a plegarse.
// Cada opción tiene un icono distinto relacionado con su significado:
//   - Certificado → medalla (reconocimiento/autenticidad)
//   - Conservación → escudo (cuidado/protección de la obra)
function iconoMeta(label) {
    const esCertificado = /certificado/i.test(label);
    const ICONO = esCertificado
        ? '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="6"/><path d="M15.48 12.83 17 22l-5-3-5 3 1.52-9.17"/></svg>' // medalla
        : '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>'; // escudo con check
    return `<span class="obra-meta-ico" data-meta-label="${escapeHtml(label)}" role="button" tabindex="0" aria-label="${escapeHtml(label)}">${ICONO}</span>`;
}

// Muestra el tooltip del icono (p.ej. "Certificado") durante ~2.5s y lo oculta.
// Delegado: funciona para cualquier tarjeta, incluso re-renderizadas.
document.addEventListener('click', (e) => {
    const ico = e.target instanceof Element ? /** @type {HTMLElement} */ (e.target.closest('.obra-meta-ico')) : null;
    if (!ico) return;
    e.stopPropagation();
    if (ico.dataset.timer) clearTimeout(Number(ico.dataset.timer));
    ico.classList.add('mostrando');
    ico.dataset.timer = String(setTimeout(() => {
        ico.classList.remove('mostrando');
        delete ico.dataset.timer;
    }, 2500));
});

// Botón de acción según el estado de la obra. Devuelve { texto, clase, icono }
// o null si el estado no merece botón.
//   - Disponible             → Comprar (ámbar)
//   - Reservado / No dispon. → Notificarme (azul)
//   - En préstamo / Exhibic. → Contactar (celeste)
//   - Vendido / Retirado     → Ver más del artista (morado)
//   - Inactivo               → sin botón
function accionParaEstado(estado) {
    const limpio = textoLimpio(estado).toLowerCase();
    const ICONO_CARRITO = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1.5"/><circle cx="20" cy="21" r="1.5"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>';
    const ICONO_CAMPANA = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>';
    const ICONO_SOBRE = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>';
    const ICONO_PALETA = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19a7 7 0 1 1 0-14c3.5 0 6.5 2.5 6.5 5 0 2-1.5 3-3 3h-2c-1.5 0-2.5 1-2.5 2.5S11 19 12 19z"/><circle cx="9" cy="9" r="0.5" fill="currentColor"/><circle cx="15" cy="9" r="0.5" fill="currentColor"/><circle cx="12" cy="6.5" r="0.5" fill="currentColor"/></svg>';

    if (limpio === 'disponible') return { texto: 'Comprar', clase: 'btn-accion-comprar', icono: ICONO_CARRITO };
    if (limpio === 'reservado' || limpio.startsWith('no disponible')) return { texto: 'Notificarme', clase: 'btn-accion-notificar', icono: ICONO_CAMPANA };
    if (limpio.includes('préstamo') || limpio.includes('prestamo') || limpio.includes('exhibición') || limpio.includes('exhibicion')) return { texto: 'Contactar', clase: 'btn-accion-contactar', icono: ICONO_SOBRE };
    if (limpio === 'vendido' || limpio.includes('retirado')) return { texto: 'Ver más del artista', clase: 'btn-accion-artista', icono: ICONO_PALETA };
    return null; // Inactivo y cualquier otro estado: sin botón
}

function crearObraCard(obra) {
    const vistas = obra.likes_count !== undefined ? obra.likes_count : 0;
    // NOTA: likes_count es para "me gusta", views_count para vistas, comments_count para comentarios
    const likesCount = obra.likes_count || 0;
    const viewsCount = obra.views_count || 0;
    const commentsCount = obra.comments_count || 0;

    const card = document.createElement('article');
    card.className = 'obra-card';
    if (obra.id !== undefined && obra.id !== null) {
        card.dataset.obraId = obra.id;
    }
    // Guardar el estado en la tarjeta: el modal lo usa para decidir si se
    // muestra el botón "Comprar Obra".
    card.dataset.estado = String(obra.estado_obra || obra.estado || obra.status || '').trim();

    const nombreArtistaDec = decodeHTMLEntities(obra.artista || '') || 'Artista';
    const nombreArtista = escapeHtml(nombreArtistaDec);
    const inicial = nombreArtistaDec.charAt(0).toUpperCase();
    const fotoArtista = obra.foto_artista || '';
    const tieneAvatar = !!fotoArtista;
    const titulo = escapeHtml(obra.titulo || 'Sin título');
    const precio = escapeHtml(obra.precio || 'N/A');

    const artistaUserId = obra.artista_user_id !== undefined && obra.artista_user_id !== null ? obra.artista_user_id : '';
    const avatarHTML = tieneAvatar 
        ? `<img src="${cloudinaryUrl(safeImgUrl(fotoArtista), 120)}"
                 srcset="${srcsetCloudinary(safeImgUrl(fotoArtista), [40, 80, 120, 240])}"
                 sizes="36px" decoding="async" loading="lazy"
                 alt="${nombreArtista}" style="--avatar-color:${obra.color_artista || obra.color_avatar || ''}" class="obra-avatar-round obra-avatar-clickable" data-artista-id="${artistaUserId}">`
        : `<div class="obra-avatar-placeholder obra-avatar-clickable" data-artista-id="${artistaUserId}">${inicial}</div>`;

    const gridOverlayHTML = `
        <div class="obra-grid-overlay" aria-hidden="true">
            <span class="obra-grid-titulo" title="${titulo}">${titulo}</span>
            <div class="obra-grid-bottom">
                <span class="obra-grid-vistas">${ICON_OJO} <span>${viewsCount}</span></span>
                <span class="obra-grid-precio">$${precio}</span>
            </div>
        </div>
    `;
    const carruselHTML = crearCarruselHTML(obra, gridOverlayHTML);

    // Franja justo encima del carrusel: IZQUIERDA = técnica + año;
    // DERECHA = soporte + dimensiones (año y dimensiones intercambiados).
    // El soporte solo muestra la parte fuera de los paréntesis
    // (ej. "Lienzo (Algodón, lino, Mezcla)" → "Lienzo").
    const tecnica = (obra.descripcion_tecnica || obra.tecnica || '').trim();
    const soporte = String(obra.soporte || '').split('(')[0].trim();
    const dimensiones = (obra.ancho && obra.alto) ? `${escapeHtml(String(obra.ancho))} × ${escapeHtml(String(obra.alto))} cm` : '';
    const anio = obra.ano ? escapeHtml(String(obra.ano)) : '';
    const metaBarHTML = (tecnica || soporte || dimensiones || anio) ? `
        <div class="obra-meta-bar">
            <span class="obra-meta-lado">
                ${tecnica ? `<span class="obra-meta-tecnica">${escapeHtml(tecnica)}</span>` : ''}
                ${anio ? `<span class="obra-meta-ano">${anio}</span>` : ''}
            </span>
            <span class="obra-meta-lado obra-meta-lado-der">
                ${soporte ? `<span class="obra-meta-soporte">${escapeHtml(soporte)}</span>` : ''}
                ${dimensiones ? `<span class="obra-meta-dimensiones">${dimensiones}</span>` : ''}
            </span>
        </div>` : '';

    // Segunda franja, debajo de la anterior: marcos • conservación (izquierda)
    // y firma (derecha) — solo la parte fuera de los paréntesis de cada opción.
    const marcos = String(obra.marcos || '').split('(')[0].trim();
    const conservacion = String(obra.conservacion || '').split('(')[0].trim();
    const firma = String(obra.firma || '').split('(')[0].trim();
    const metaBar2HTML = (marcos || conservacion || firma) ? `
        <div class="obra-meta-bar obra-meta-bar-2">
            <span class="obra-meta-lado">
                ${marcos ? `<span class="obra-meta-marcos">${escapeHtml(marcos)}</span>` : ''}
                ${conservacion ? `<span class="obra-meta-item">${iconoMeta('Conservación')}<span class="obra-meta-tooltip">Conservación</span><span class="obra-meta-texto">${escapeHtml(conservacion)}</span></span>` : ''}
            </span>
            <span class="obra-meta-lado obra-meta-lado-der">
                ${firma ? `<span class="obra-meta-firma">${escapeHtml(firma)}</span>` : ''}
            </span>
        </div>` : '';

    // Franja inferior (entre el carrusel y las métricas): IZQUIERDA =
    // certificado • procedencia; DERECHA = estado como rectángulo curvo de
    // color según el estado que eligió el autor.
    // El backend puede devolver el estado como estado_obra, estado o status.
    const estado = String(obra.estado_obra || obra.estado || obra.status || '').trim();
    const certificado = String(obra.certificado || '').split('(')[0].trim();
    const procedencia = String(obra.procedencia || '').split('(')[0].trim();
    const estadoColor = colorDeEstado(estado);
    // El badge muestra el estado SIN los paréntesis ("Disponible (en venta)" →
    // "Disponible") con el MISMO aspecto outline del botón Comprar: borde y
    // texto del color según la opción, fondo transparente.
    const estadoLimpio = textoLimpio(estado);
    const metaBar3HTML = (estado || certificado || procedencia) ? `
        <div class="obra-meta-bar obra-meta-bar-3">
            <span class="obra-meta-lado">
                ${certificado ? `<span class="obra-meta-item">${iconoMeta('Certificado')}<span class="obra-meta-tooltip">Certificado</span><span class="obra-meta-texto">${escapeHtml(certificado)}</span></span>` : ''}
                ${procedencia ? `<span class="obra-meta-procedencia">${escapeHtml(procedencia)}</span>` : ''}
            </span>
            ${estado ? `<span class="obra-estado-badge" style="--estado-color:${estadoColor};--estado-texto:${textoLegibleSobre(estadoColor)}">${escapeHtml(estadoLimpio)}</span>` : ''}
        </div>` : '';

    // Etiqueta de concurso: la obra participa en un Comcon (backend devuelve
    // comcon_id/comcon_titulo al hacer JOIN con comcons).
    const comconTitulo = (obra.comcon_titulo || '').trim();
    const comconHTML = comconTitulo ? `
        <div class="obra-comcon-chip" title="Obra participante en un Comcon">
            <span class="obra-comcon-chip-texto">Participa en: ${escapeHtml(comconTitulo)}</span>
        </div>` : '';

    card.innerHTML = `
        <div class="obra-card-inner">
            <!-- Header: avatar + nombre artista | título marquee | precio -->
            <div class="obra-artista-row">
                <div class="obra-artista-left">
                    ${avatarHTML}
                    <span class="obra-artista-nombre">${nombreArtista}</span>
                </div>
                <div class="obra-titulo-marquee">
                    <span class="marquee-text">${titulo}</span>
                </div>
                <span class="obra-precio-top">$${precio}</span>
            </div>
            ${comconHTML}

            <!-- Franja 1 (técnica/año/soporte/dimensiones) + Franja 2 (marcos/conservación/firma) -->
            ${metaBarHTML}
            ${metaBar2HTML}

            <!-- Carrusel de imágenes (incluye overlay para modo grid) -->
            ${carruselHTML}

            <!-- Franja 3: estado (rectángulo de color, derecha) + certificado/procedencia (izquierda) -->
            ${metaBar3HTML}

            <!-- Barra inferior sólida: botón de acción + lupa (izq) | métricas (der) -->
            <div class="obra-metricas-bar">
                <div class="obra-metricas-izq">
                    <button class="btn-ver-detalles btn-detalles-toggle" aria-label="Ver detalles" title="Ver detalles">
                        <svg class="icon-lupa" xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                        <svg class="icon-volver" xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:none"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
                    </button>
                    <!-- Botón de acción según el estado (Comprar/Notificarme/Contactar/
                         Ver más); anima al aparecer el cavent en pantalla -->
                    ${(() => { const a = accionParaEstado(estado); return a ? `<button type="button" class="btn-accion-obra ${a.clase}">${a.icono}<span>${a.texto}</span></button>` : ''; })()}
                </div>
                <div class="metrica-right">
                    <span class="metrica-item metrica-vistas">${ICON_OJO} <span>${viewsCount}</span></span>
                    <span class="metrica-item metrica-comentario">${ICON_COMENTARIO} <span>${commentsCount}</span></span>
                    <span class="metrica-item metrica-like">${ICON_CORAZON} <span>${likesCount}</span></span>
                </div>
            </div>
        </div>
    `;

    // Inicializar carrusel después de agregar al DOM
    requestAnimationFrame(() => initCarrusel(card));

    // El viewport muestra la imagen con su MISMO aspecto real (4:5 o 1:1 según
    // cómo la recortó el autor al subirla), tanto en el carrusel como en el
    // modo grid: así las tarjetas del grid (masonry) tienen alturas variadas
    // en lugar de una cuadrícula uniforme. El CSS usa 4/5 como fallback
    // mientras la imagen carga.
    const primera = /** @type {HTMLImageElement} */ (card.querySelector('.obra-carousel-slide img'));
    const viewport = /** @type {HTMLElement} */ (card.querySelector('.obra-carousel-viewport'));
    if (primera && viewport) {
        const aplicarRatio = () => {
            const w = primera.naturalWidth, h = primera.naturalHeight;
            if (w && h) viewport.style.aspectRatio = String(w / h);
        };
        if (primera.complete && primera.naturalWidth) aplicarRatio();
        else primera.addEventListener('load', aplicarRatio, { once: true });
    }

    return card;
}

export function mostrarGaleria(obras, container, onDetalle, onAvatarClick) {
    gridContainerEl = container;
    gridCallbacks = { onDetalle, onAvatarClick };
    container.innerHTML = '';
    if (!obras || obras.length === 0) {
        container.innerHTML = '<p style="text-align:center; color:var(--color-gray-400); padding: 2rem;">No hay obras disponibles.</p>';
        return;
    }
    obras.forEach(obra => {
        const card = crearObraCard(obra);

        // Clic en el avatar del artista: abre su perfil
        if (onAvatarClick) {
            const avatarEl = /** @type {HTMLElement} */ (card.querySelector('.obra-avatar-clickable'));
            if (avatarEl) {
                avatarEl.addEventListener('click', (e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    const artistaId = avatarEl.dataset.artistaId;
                    if (artistaId) onAvatarClick(artistaId);
                });
            }
        }

        // Clic en el botón lupa/volver → abre/cierra modal
        const btnToggle = card.querySelector('.btn-detalles-toggle');
        if (btnToggle) {
            btnToggle.addEventListener('click', (e) => {
                e.stopPropagation();
                const modal = document.getElementById('modal-detalles-cavent');
                const modalOpen = modal && !modal.classList.contains('hidden');
                if (modalOpen) {
                    cerrarDetalleCavent();
                } else {
                    abrirDetalleCavent(obra.id, card);
                    /** @type {HTMLElement} */ (btnToggle.querySelector('.icon-lupa')).style.display = 'none';
                    /** @type {HTMLElement} */ (btnToggle.querySelector('.icon-volver')).style.display = '';
                    btnToggle.setAttribute('aria-label', 'Volver');
                    btnToggle.setAttribute('title', 'Volver');
                }
            });
        }

        // Clic en reacciones (vistas/comentarios/me gusta)
        card.querySelectorAll('.metrica-item').forEach(item => {
            item.addEventListener('click', (e) => {
                e.stopPropagation();
                manejarReaccion(item, obra.id, obra.artista_user_id);
            });
        });

        if (onDetalle) {
            card.addEventListener('click', (e) => {
            // El target de un clic puede ser cualquier cosa (window, document): se comprueba.
            const objetivo = e.target instanceof Element ? e.target : null;
            if (!objetivo) return;
                if (objetivo.closest('.obra-carousel-dot')) return;
                if (objetivo.closest('.btn-ver-detalles')) return;
                if (objetivo.closest('.metrica-item')) return;
                // El icono explicativo (Certificado/Conservación) muestra su
                // tooltip: no debe abrir el modal de descripción encima
                if (objetivo.closest('.obra-meta-ico')) return;
                // El botón de acción tiene su propia acción (comprar/contactar…)
                if (objetivo.closest('.btn-accion-obra')) return;
                onDetalle(obra.id);
            });
        }
        container.appendChild(card);

        // Aplicar estado "liked" si el usuario ya reaccionó
        if (window._likedObras && window._likedObras.has(obra.id)) {
            const likeItem = card.querySelector('.metrica-like');
            if (likeItem) likeItem.classList.add('liked');
        }
    });

    // IntersectionObserver: contar vistas automáticamente
    setupViewTracking(container, obras);
}

// ============================================
// CONTADOR DE VISTAS (IntersectionObserver)
// ============================================

// Set global para no repetir vistas en la misma sesión
if (!window._vistasRegistradas) window._vistasRegistradas = new Set();

const VIEW_TIMERS = new Map(); // obraId → timeout

export function setupViewTracking(container, obras) {
    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            const obraId = parseInt(/** @type {HTMLElement} */ (entry.target).dataset.obraId ?? '0');
            if (!obraId) return;
            if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
                // Animación del rectángulo de estado: solo cuando el cavent
                // se muestra en pantalla (una sola vez por tarjeta).
                const badge = /** @type {HTMLElement} */ (entry.target.querySelector('.obra-estado-badge'));
                if (badge && !badge.dataset.animado) {
                    badge.dataset.animado = '1';
                    badge.classList.add('estado-anim');
                }
                // Animación del botón de acción (Comprar/Notificarme/...):
                // entra con un desliz suave cuando el cavent aparece al hacer
                // scroll (una vez).
                const btnAccion = /** @type {HTMLElement} */ (entry.target.querySelector('.btn-accion-obra'));
                if (btnAccion && !btnAccion.dataset.animado) {
                    btnAccion.dataset.animado = '1';
                    btnAccion.classList.add('accion-anim');
                }
                // Visible >50% → iniciar timer de 2.5s
                if (!VIEW_TIMERS.has(obraId) && !window._vistasRegistradas.has(obraId)) {
                    const timer = setTimeout(() => {
                        registrarVista(obraId, entry.target);
                        VIEW_TIMERS.delete(obraId);
                    }, 2500);
                    VIEW_TIMERS.set(obraId, timer);
                }
            } else {
                // Salió del viewport → cancelar timer
                if (VIEW_TIMERS.has(obraId)) {
                    clearTimeout(VIEW_TIMERS.get(obraId));
                    VIEW_TIMERS.delete(obraId);
                }
            }
        });
    }, { threshold: 0.5 });

    obras.forEach(obra => {
        // [data-obra-id] cubre tanto .obra-card (galería) como .perfil-obra-card (perfil)
        const card = container.querySelector(`[data-obra-id="${obra.id}"]`);
        if (card) observer.observe(card);
    });
}

// Actualiza el contador de vistas en TODAS las cards de la obra:
// galería (barra de métricas + overlay grid) y perfil (miniatura).
function actualizarContadoresVistas(obraId, vistas) {
    if (vistas === undefined || vistas === null) return;
    const todas = document.querySelectorAll(
        `.obra-card[data-obra-id="${obraId}"], .perfil-obra-card[data-obra-id="${obraId}"]`
    );
    todas.forEach(card => {
        card.querySelectorAll(
            '.metrica-item.metrica-vistas > span, .obra-grid-vistas > span, .perfil-card-vistas-num'
        ).forEach(span => { span.textContent = vistas; });
    });
}

async function registrarVista(obraId, cardEl) {
    // No registrar dos veces la misma obra en la sesión (defensa extra:
    // el mismo card puede estar observado desde galería y perfil)
    if (window._vistasRegistradas.has(obraId)) return;
    window._vistasRegistradas.add(obraId);
    try {
        const res = await apiRequest(`/obras/${obraId}/reaccion`, {
            method: 'POST',
            body: JSON.stringify({ tipo: 'view' })
        });
        if (res && res.totales) {
            actualizarContadoresVistas(obraId, res.totales.views);
        }
    } catch (e) {
        // Silencioso
    }
}

// Cierra el modal de descripción (lupa) y devuelve los botones a estado "lupa".
// Basta con añadir .hidden: el MutationObserver de vigilarModalDetalles()
// libera el bloqueo de fondo y desactiva la guardia de gesto.
// Es idempotente y seguro aunque el modal no esté abierto.
export function cerrarDetalleCavent() {
    const modal = document.getElementById('modal-detalles-cavent');
    if (modal) modal.classList.add('hidden');
    document.querySelectorAll('.btn-detalles-toggle').forEach(btn => {
        const lupa = /** @type {HTMLElement} */ (btn.querySelector('.icon-lupa'));
        const volver = /** @type {HTMLElement} */ (btn.querySelector('.icon-volver'));
        if (lupa) lupa.style.display = '';
        if (volver) volver.style.display = 'none';
        btn.setAttribute('aria-label', 'Ver detalles');
        btn.setAttribute('title', 'Ver detalles');
    });
}

// El modal deja la app sin scroll (overflow:hidden + guardia de gesto): si el
// usuario navega con él abierto, hay que cerrarlo o el editor de creación
// queda inutilizable.
registrarOverlay('modal-detalle-cavent', cerrarDetalleCavent);

export async function abrirDetalleCavent(obraId, cardElement) {
    const modal = document.getElementById('modal-detalles-cavent');
    if (!modal) return;

    // Resetear todos los botones toggle a estado "lupa"
    document.querySelectorAll('.btn-detalles-toggle').forEach(btn => {
        /** @type {HTMLElement} */ (btn.querySelector('.icon-lupa')).style.display = '';
        /** @type {HTMLElement} */ (btn.querySelector('.icon-volver')).style.display = 'none';
        btn.setAttribute('aria-label', 'Ver detalles');
        btn.setAttribute('title', 'Ver detalles');
    });

    // Alinear el modal SOLO con el contenedor de imágenes del carrusel
    // (no con toda la tarjeta): top/bottom se toman del .obra-carousel.
    const modalContent = /** @type {HTMLElement} */ (modal.querySelector('.modal-cavent-detalle'));
    if (cardElement && modalContent) {
        const carousel = cardElement.querySelector('.obra-carousel');
        if (carousel) {
            const rect = carousel.getBoundingClientRect();
            modalContent.style.top = rect.top + 'px';
            modalContent.style.bottom = (window.innerHeight - rect.bottom) + 'px';
        } else {
            modalContent.style.top = '';
            modalContent.style.bottom = '';
        }
    }

    modal.classList.remove('hidden');

    try {
        const data = await apiRequest(`/obras/${obraId}`);
        const o = data && (data.obra || data.id) ? (data.obra || data) : null;
        if (!o || !o.id) {
            return;
        }

        // Poblar campos (técnica, soporte, marcos, firma, conservación,
        // estado, procedencia y certificado ya NO van en el modal: se muestran
        // en las franjas de la tarjeta del cavent). Aquí solo queda la
        // descripción.
        // textContent NO interpreta entidades: hay que decodificar antes.
        /** @type {HTMLElement} */ (document.getElementById('detalle-descripcion')).textContent =
            decodeHTMLEntities(o.descripcion_artistica || o.descripcion || '—');

    } catch (error) {
        debugLog.error('Error al cargar detalle de obra:', error);
    }
}

// ============================================
// POPOVER DE VISTAS (solo dueño)
// ============================================
/** @type {HTMLElement | null} */
let vistasPopover = null;
/** @type {(() => void) | null} */
let vistasCloseHandler = null;

function cerrarVistasPopover() {
    if (vistasCloseHandler) {
        document.removeEventListener('click', vistasCloseHandler, true);
        vistasCloseHandler = null;
    }
    if (vistasPopover) {
        vistasPopover.remove();
        vistasPopover = null;
    }
}

function timeAgoShortV(dateStr) {
    if (!dateStr) return '';
    const diff = Date.now() - new Date(dateStr).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'Ahora';
    if (mins < 60) return `Hace ${mins}m`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `Hace ${hours}h`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `Hace ${days}d`;
    return new Date(dateStr).toLocaleDateString('es-VE');
}

async function mostrarVistas(obraId, anchorEl) {
    // Remover popover anterior (y su listener) para no acumular handlers
    cerrarVistasPopover();

    const popover = document.createElement('div');
    popover.className = 'vistas-popover';
    popover.innerHTML = '<div class="vistas-popover-loading">Cargando...</div>';
    document.body.appendChild(popover);
    vistasPopover = popover;

    // Posicionar arriba del ícono
    const rect = anchorEl.getBoundingClientRect();
    popover.style.bottom = (window.innerHeight - rect.top + 8) + 'px';
    popover.style.right = (window.innerWidth - rect.right) + 'px';

    // Cerrar al tocar fuera (capture: atrapa el click antes que otros handlers).
    // Se usa anchorEl.contains(e.target) porque el click suele caer en el SVG
    // del ícono y no en el propio elemento anchor.
    const closeHandler = (e) => {
        if (!popover.contains(e.target) && !anchorEl.contains(e.target)) {
            cerrarVistasPopover();
        }
    };
    vistasCloseHandler = closeHandler;
    document.addEventListener('click', closeHandler, true);

    try {
        const data = await apiRequest(`/obras/${obraId}/vistas`);
        if (!data || data.error) {
            popover.innerHTML = '<div class="vistas-popover-empty">' + (data?.error || 'Error de conexión') + '</div>';
            return;
        }
        const vistas = data.vistas || [];
        if (!vistas.length) {
            popover.innerHTML = '<div class="vistas-popover-empty">Nadie ha visto tu cavent aún</div>';
            return;
        }
        popover.innerHTML = `
            <div class="vistas-popover-title">Visto por</div>
            <div class="vistas-list">
            ${vistas.map(v => {
                const inicial = (decodeHTMLEntities(v.nombre_artista || '') || '?').charAt(0).toUpperCase();
                const avatarHTML = v.foto_perfil
                    ? `<img src="${cloudinaryUrl(safeImgUrl(v.foto_perfil), 120)}"
                           srcset="${srcsetCloudinary(safeImgUrl(v.foto_perfil), [40, 80, 120, 240])}"
                           sizes="36px" decoding="async" loading="lazy" class="vistas-avatar" style="--avatar-color:${v.color_avatar || v.autor_color || ''}">`
                    : `<div class="vistas-avatar vistas-avatar-default">${inicial}</div>`;
                return `<div class="vistas-item">
                    ${avatarHTML}
                    <span class="vistas-nombre">${renderText(v.nombre_artista) || 'Usuario'}</span>
                    <span class="vistas-fecha">${timeAgoShortV(v.created_at)}</span>
                </div>`;
            }).join('')}
            </div>
        `;
    } catch (err) {
        popover.innerHTML = '<div class="vistas-popover-empty">Error: ' + (/** @type {{ message?: string }} */ (err).message || 'desconocido') + '</div>';
    }
}

// ============================================
// REACCIONES (VISTOS / COMENTARIOS / ME GUSTA)
// ============================================
function manejarReaccion(itemEl, obraId, artistaOwnerId) {
    // Comentarios: abrir drawer
    if (itemEl.classList.contains('metrica-comentario')) {
        abrirComentarios(obraId, itemEl.closest('.obra-card'));
        return;
    }

    // Vistas: mostrar quién vio (solo dueño)
    if (itemEl.classList.contains('metrica-vistas')) {
        if (artistaActual && artistaActual.id === artistaOwnerId) {
            mostrarVistas(obraId, itemEl);
        }
        return;
    }

    // Solo permitir "me gusta"
    const esLike = itemEl.classList.contains('metrica-like');
    if (!esLike) return;

    const counterSpan = itemEl.querySelector('span');
    if (!counterSpan) return;

    const isLiked = itemEl.classList.contains('liked');
    const current = parseInt(counterSpan.textContent) || 0;

    if (isLiked) {
        // Quitar like
        itemEl.classList.remove('liked');
        counterSpan.textContent = Math.max(0, current - 1);
        if (window._likedObras) window._likedObras.delete(obraId);
    } else {
        // Dar like
        itemEl.classList.add('liked');
        counterSpan.textContent = current + 1;
        if (!window._likedObras) window._likedObras = new Set();
        window._likedObras.add(obraId);
    }

    // Enviar al backend (toggle: añade o quita)
    apiRequest(`/obras/${obraId}/reaccion`, {
        method: 'POST',
        body: JSON.stringify({ tipo: 'like' })
    }).catch(err => {
        // Revertir en caso de error
        if (isLiked) {
            itemEl.classList.add('liked');
            counterSpan.textContent = current;
        } else {
            itemEl.classList.remove('liked');
            counterSpan.textContent = current;
        }
        debugLog.error('Error al enviar reacción:', err);
    });
}