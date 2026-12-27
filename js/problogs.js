// @ts-check
// js/problogs.js
// ============================================================
// PROBLOGS: publicaciones de blog del artista sobre su proceso creativo.
// ------------------------------------------------------------
// Cuatro partes:
//   1. EDITOR: el marco es un campo editable donde el autor escribe seguido y
//      las imágenes entran como etiquetas <image>nombre.jpg</image>.
//   2. FEED de publicaciones en la sección #problogs, con filtro Todas / Mías.
//   3. VISTA DE LECTURA de una publicación completa.
//   4. EDICIÓN y BORRADO de las propias.
//
// SEGURIDAD: todo el texto del usuario pasa por renderText() (escapa y
// normaliza entidades) y toda imagen por safeImgUrl()/cloudinaryUrl(), según la
// regla del README. El justificado es solo CSS.
//
// Hay DOS marcas de texto, y ninguna es HTML del usuario:
//   - <image>nombre.jpg</image>  ->  se parte en bloques antes de salir y, al
//     pintarse, se sustituye por la imagen de verdad.
//   - Un subconjunto de Markdown (negrita, cursiva, código, títulos, listas,
//     citas y enlaces): renderMarkdown() ESCAPA primero el texto y solo después
//     cambia las marcas por etiquetas nuestras. Por eso escribir <script> sale
//     como texto y un enlace con javascript: no se convierte en enlace.
//
// Las imágenes usan el MISMO esquema de slots que los Cavents (imagen_0..4), y
// el backend las devuelve como array POSICIONAL de 5: el índice ES el slot, así
// que cada bloque resuelve su imagen con imagenes[slot] sin ambigüedad. Por eso
// las imágenes ya guardadas conservan su slot aunque el autor las mueva de
// sitio en el texto: no hay que volver a subirlas.
//
// El filtro "Mías" no es un adorno: los borradores NO aparecen en el feed
// público, así que sin una lista propia una publicación guardada como borrador
// quedaría imposible de encontrar y de editar.
// ============================================================
import { API_BASE_URL, apiRequest, getAuthToken, cerrarSesionLocal } from './config.js?v=29a6813d18';
import { renderText, escapeHtml, safeImgUrl, cloudinaryUrl, srcsetCloudinary, debugLog, decodeHTMLEntities, errorDeImagen, conTransicion, desplazarA, cuandoLibre } from './utils.js?v=6fc6bda81b';
import { showSuccess, showError, showConfirm } from './notificaciones.js?v=a2dfb905a6';
import { abrirCrearDesdeIcono, volverDesdeIcono, toggleProblogs, registrarRefrescoProblogs } from './galeria-ui.js?v=ff16337f61';
// Los comentarios de Problogs ya NO usan el cajón de Cavents: van dentro de la
// publicación (ver el bloque de comentarios más abajo).
import { registrarOverlay } from './overlays.js?v=b94e8d4301';
// La vista previa se muestra a pantalla completa: se congela el fondo con el
// mismo mecanismo que el cajón de comentarios.
import { bloquearFondo, liberarFondo } from './bloqueo-fondo.js?v=4464d46b67';
// Solo para firmar la vista previa con el nombre del artista.
import { artistaActual } from './auth.js?v=00ee6a34fb';

// Anchos que se ofrecen en el `srcset` de las imagenes de Problogs. El navegador elige uno segun el
// hueco (`sizes`) y la densidad de pantalla, asi que en un movil normal NO se baja el grande:
//   - LECTURA: la imagen ocupa el ancho de su columna (hasta ~720px en escritorio).
//   - PORTADA: la tarjeta del feed (hasta ~520px en escritorio, franja 16/10).
const ANCHOS_LECTURA = [480, 720, 1080, 1440];
const ANCHOS_PORTADA = [320, 480, 640, 960];

/**
 * Una publicacion de Problogs tal como la devuelve el backend: solo los campos que usa
 * este modulo. El indice deja pasar los demas sin tener que listarlos todos.
 * @typedef {{ id?: number | string, titulo?: string, comentarios_count?: number, [clave: string]: any }} Problog
 */
const MAX_IMAGENES = 8;
const MAX_TEXTO = 20000;
const MIN_ALTO_CONTENIDO = 260;
// A partir de cuánto se considera que la ventana visible se encogió por el teclado.
const TECLADO_UMBRAL = 100;

let form, tituloEl, contenidoEl, archivoEl, etiquetasEl, addImagenBtn, guardarBtn, limpiarBtn, vistaPreviaBtn, portadasEl;
let feedEl, detalleEl, seccionEl, masBtn;

// Imágenes del contenido en curso, por el nombre que aparece en la etiqueta:
//   locales   -> { file, previewUrl }  (elegidas y todavía sin subir)
//   guardadas -> { slot, url, pie }    (ya en el servidor, al editar)
let imagenesLocales = new Map();
let imagenesGuardadas = new Map();
// Cuál de esas imágenes va de portada (por nombre; el slot se resuelve al guardar).
/** @type {string | null} */ let portadaNombre = null;
// Firma de lo último pintado en los cuadros de portada (evita repintar en cada tecla).
let firmaPortadas = '';
let observandoSeccion = false;
let feedCargado = false;
let guardando = false;
// Estado con el que se guardará: 'publicado' al crear y el que tuviera la
// publicación al editar (así un borrador antiguo no se publica sin querer).
let estadoActual = 'publicado';

// Paginación del feed
const POR_PAGINA = 10;
let paginaFeed = 1;
let hayMasFeed = false;
let cargandoFeed = false;
/** @type {IntersectionObserver | null} */ let observadorFeed = null;

// Estado de edición
let editandoId = null;        // null = creando; si no, id de la publicación
/** @type {Problog | null} */ let publicacionAbierta = null;

// ============================================================
// UTILIDADES
// ============================================================
// Tiempo TRANSCURRIDO desde que se publicó («hace 5 minutos», «hace 2 días»).
function tiempoTranscurrido(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const segundos = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
    if (segundos < 60) return 'ahora mismo';
    const minutos = Math.floor(segundos / 60);
    if (minutos < 60) return 'hace ' + minutos + (minutos === 1 ? ' minuto' : ' minutos');
    const horas = Math.floor(minutos / 60);
    if (horas < 24) return 'hace ' + horas + (horas === 1 ? ' hora' : ' horas');
    const dias = Math.floor(horas / 24);
    if (dias < 7) return 'hace ' + dias + (dias === 1 ? ' día' : ' días');
    if (dias < 30) {
        const semanas = Math.floor(dias / 7);
        return 'hace ' + semanas + (semanas === 1 ? ' semana' : ' semanas');
    }
    if (dias < 365) {
        const meses = Math.floor(dias / 30);
        return 'hace ' + meses + (meses === 1 ? ' mes' : ' meses');
    }
    const anios = Math.floor(dias / 365);
    return 'hace ' + anios + (anios === 1 ? ' año' : ' años');
}

// Avatar del autor: su foto o, si no tiene, su inicial. La clase se pasa para
// poder usar el mismo trozo en la tarjeta y en la vista de lectura.
function avatarHTML(p, clase) {
    const autor = decodeHTMLEntities((p && p.nombre_artista) || 'Artista');
    const inicial = autor.trim().charAt(0).toUpperCase() || '?';
    return (p && p.foto_artista)
        ? `<img class="${clase}" style="--avatar-color:${p.color_artista || p.autor_color || p.color_avatar || ''}" src="${safeImgUrl(cloudinaryUrl(p.foto_artista, 96))}"
                srcset="${srcsetCloudinary(p.foto_artista, [48, 96, 144])}"
                sizes="44px" decoding="async" loading="lazy" alt="">`
        : `<span class="${clase} problog-card-avatar-def" style="--avatar-color:${p.autor_color || p.color_avatar || p.color_artista || ''}">${escapeHtml(inicial)}</span>`;
}

// Iconos de las acciones propias (editar y eliminar).
const ICONO_EDITAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
const ICONO_BORRAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';

// Acciones de una publicación propia, en iconos, para ponerlas junto al tiempo.
function accionesIconosHTML(p) {
    return `<span class="problog-acciones-iconos">` +
        `<button type="button" class="problog-accion-icono" data-problog-editar="${p.id}" title="Editar" aria-label="Editar">${ICONO_EDITAR}</button>` +
        `<button type="button" class="problog-accion-icono problog-accion-icono-borrar" data-problog-eliminar="${p.id}" title="Eliminar" aria-label="Eliminar">${ICONO_BORRAR}</button>` +
        `</span>`;
}

// ============================================================
// CONTENIDO: TEXTO CON ETIQUETAS DE IMAGEN
// ------------------------------------------------------------
// El marco es un campo editable de verdad: el autor escribe seguido y, al
// añadir una imagen, se inserta su etiqueta <image>nombre.jpg</image> justo
// donde tenía el cursor. Al guardar, ese texto se parte en los bloques que
// entiende el servidor (texto / imagen); en la vista previa y en la lectura,
// cada etiqueta se ve como la imagen de verdad.
// ============================================================
const RE_IMAGEN = /<image>\s*([^<>\n]+?)\s*<\/image>/gi;

// Parte el texto en tramos: { tipo:'texto', contenido } | { tipo:'imagen', nombre }
function analizarContenido(texto) {
    const tramos = [];
    const t = String(texto || '');
    let ultimo = 0;
    RE_IMAGEN.lastIndex = 0;
    let m;
    while ((m = RE_IMAGEN.exec(t)) !== null) {
        const antes = t.slice(ultimo, m.index);
        if (antes.trim()) tramos.push({ tipo: 'texto', contenido: antes });
        tramos.push({ tipo: 'imagen', nombre: m[1] });
        ultimo = m.index + m[0].length;
    }
    const resto = t.slice(ultimo);
    if (resto.trim()) tramos.push({ tipo: 'texto', contenido: resto });
    return tramos;
}

// Nombre de archivo de una imagen ya guardada, sacado de su URL.
function nombreDeUrl(url) {
    const limpio = String(url || '').split('?')[0].split('#')[0];
    const partes = limpio.split('/');
    return partes[partes.length - 1] || 'imagen.jpg';
}

// El nombre es lo que identifica la etiqueta, así que no puede repetirse.
function nombreUnico(nombre) {
    const base = String(nombre || '').trim().replace(/[<>/\\]/g, '') || 'imagen.jpg';
    const usado = (n) => imagenesLocales.has(n) || imagenesGuardadas.has(n);
    if (!usado(base)) return base;
    const punto = base.lastIndexOf('.');
    const raiz = punto > 0 ? base.slice(0, punto) : base;
    const ext = punto > 0 ? base.slice(punto) : '';
    let i = 2;
    while (usado(raiz + '-' + i + ext)) i++;
    return raiz + '-' + i + ext;
}

function contarImagenes() {
    // Se cuentan NOMBRES distintos: repetir la misma etiqueta <image> en el texto
    // no gasta un slot, pero antes contaba varias veces y bloqueaba el "+"
    // (creía estar en el máximo) con menos de 8 imágenes reales.
    const vistas = new Set();
    analizarContenido(contenidoEl ? contenidoEl.value : '')
        .forEach((t) => { if (t.tipo === 'imagen') vistas.add(t.nombre); });
    return vistas.size;
}

// El número de imágenes no se enseña (se quitó el contador), pero sigue
// haciendo falta para no pasar del máximo: el icono se desactiva al llegar.
// De paso se repintan los cuadros de portada y se liberan las vistas previas de
// las imágenes que ya no están en el texto.
function actualizarContador() {
    const nombres = new Set();
    analizarContenido(contenidoEl ? contenidoEl.value : '')
        .forEach((t) => { if (t.tipo === 'imagen') nombres.add(t.nombre); });
    if (addImagenBtn) addImagenBtn.disabled = nombres.size >= MAX_IMAGENES;

    // Al borrar la etiqueta <image> del texto, su objectURL se quedaba vivo hasta
    // vaciar el editor: si el autor añade y quita imágenes, se acumulan blobs en
    // memoria. Se revoca la vista previa, pero se conserva el archivo: si vuelve a
    // escribir la etiqueta, la vista previa se recrea (ver imagenesDelContenido).
    imagenesLocales.forEach((img, nombre) => {
        if (!nombres.has(nombre) && img.previewUrl) {
            URL.revokeObjectURL(img.previewUrl);
            img.previewUrl = '';
        }
    });

    pintarPortadas();
}

// Imágenes que hay ahora mismo en el contenido, en el orden en que aparecen.
function imagenesDelContenido() {
    const vistas = new Set();
    const lista = [];
    analizarContenido(contenidoEl ? contenidoEl.value : '').forEach((t) => {
        if (t.tipo !== 'imagen' || vistas.has(t.nombre)) return;
        vistas.add(t.nombre);
        const local = imagenesLocales.get(t.nombre);
        const guardada = imagenesGuardadas.get(t.nombre);
        // Si su vista previa se revocó al quitar la etiqueta, se rehace desde el
        // archivo (que sigue en memoria) para que el cuadro se vea.
        if (local && !local.previewUrl && local.file) {
            local.previewUrl = URL.createObjectURL(local.file);
        }
        const url = (local && local.previewUrl) || (guardada && guardada.url) || '';
        if (url) lista.push({ nombre: t.nombre, url: url });
    });
    return lista;
}

// Los cuadros de «Imagen de portada»: uno por cada imagen que se puede subir.
// Los que no tienen imagen salen vacíos (para que se vea el hueco que queda) y
// el elegido lleva la marca. Si la portada elegida desaparece del texto, se cae
// a la primera imagen.
function pintarPortadas() {
    if (!portadasEl) return;
    const lista = imagenesDelContenido();
    if (portadaNombre && !lista.some((i) => i.nombre === portadaNombre)) portadaNombre = null;
    if (!portadaNombre && lista.length > 0) portadaNombre = lista[0].nombre;

    // Esto se llama en CADA pulsación del contenido (actualizarContador), así que
    // repintar siempre son 8 botones + innerHTML por tecla. Se compara una firma
    // y solo se repinta cuando cambia lo que se muestra.
    const firma = lista.map((i) => i.nombre + '#' + i.url).join('|') + '@' + (portadaNombre || '');
    if (firma === firmaPortadas) return;
    firmaPortadas = firma;

    let html = '';
    for (let i = 0; i < MAX_IMAGENES; i++) {
        const img = lista[i];
        if (!img) {
            html += '<div class="problog-portada-cuadro vacio" aria-hidden="true"></div>';
            continue;
        }
        const elegida = img.nombre === portadaNombre;
        // La imagen ocupa el cuadro entero; la elegida se distingue por el borde
        // blanco más grueso, sin ninguna etiqueta encima.
        html += '<button type="button" class="problog-portada-cuadro' + (elegida ? ' elegida' : '') + '"' +
            ' data-portada="' + escapeHtml(img.nombre) + '"' +
            ' aria-pressed="' + (elegida ? 'true' : 'false') + '"' +
            ' title="' + (elegida ? 'Portada elegida' : 'Usar como portada') + '">' +
            // Miniatura del selector: un cuadro pequeno, asi que se ofrecen anchos pequenos.
            '<img src="' + safeImgUrl(cloudinaryUrl(img.url, 192)) + '"' +
            ' srcset="' + srcsetCloudinary(img.url, [96, 192, 384]) + '"' +
            ' sizes="120px" alt="" loading="lazy" decoding="async">' +
            '</button>';
    }
    portadasEl.innerHTML = html;
}

// El marco crece con lo que se escribe, sin scroll propio.
function ajustarAltoContenido() {
    if (!contenidoEl) return;
    // Con el panel OCULTO no se puede medir: scrollHeight vale 0 y el alto se
    // quedaría en el mínimo (260px) con el texto cortado. Pasa al preparar una
    // edición, que rellena el contenido antes de abrir el panel; en cuanto el
    // panel es visible se vuelve a medir (ver el listener de animationend).
    if (contenidoEl.offsetParent === null) return;
    contenidoEl.style.height = 'auto';
    contenidoEl.style.height = Math.max(MIN_ALTO_CONTENIDO, contenidoEl.scrollHeight) + 'px';
}

// Reintenta medir el alto hasta que el editor tenga layout. Se usa cuando el
// contenido se rellena con el panel todavía oculto (edición): el panel se abre
// en transición y hasta que no se pinta no hay nada que medir. En cuanto se
// puede medir se para; si nunca llega a verse, se rinde sin tocar nada.
function ajustarAltoContenidoCuandoSePueda(intentos = 25) {
    if (!contenidoEl) return;
    if (contenidoEl.offsetParent !== null) {
        ajustarAltoContenido();
        return;
    }
    if (intentos <= 0) return;
    setTimeout(() => ajustarAltoContenidoCuandoSePueda(intentos - 1), 100);
}

// Hueco de abajo: lo que tapan las barras fijas (nav + pestañas + barra de crear)
// no es un valor fijo, así que se mide en vivo. Si no se ajusta, o el último
// campo (Etiquetas) queda detrás de las barras, o sobra un vacío grande.
//
// Con el teclado abierto las barras y el nav quedan POR DETRÁS del teclado, así
// que no hay que reservarles nada: ahí el hueco baja al mínimo y el contenido
// termina justo donde se escribe (que es lo que se ve al bajar). La clase
// `problog-teclado` en el body sirve para quitar también los otros rellenos
// inferiores (el del formulario y el del main) mientras el teclado está abierto.
function ajustarHuecoInferior() {
    const cont = document.getElementById('crear-problogs-contenido');
    if (!cont) return;
    // Con el editor OCULTO (el panel aún cerrado, o la pestaña Cavents puesta)
    // las barras miden 0: el hueco salía corto y luego daba un salto al abrirse.
    // Se recalcula cuando el editor se ve (listener de la pestaña y observer).
    if (cont.offsetParent === null) return;
    const alto = (el) => (el ? el.getBoundingClientRect().height : 0);
    const reserva = alto(document.getElementById('toggle-panel'))
        + alto(document.getElementById('crear-tabs'))
        + alto(document.getElementById('problog-nav-bar'));

    // La ventana visible se encoge con el teclado. Se comparan las dos medidas
    // (innerHeight y clientHeight) porque según el navegador encoge una u otra.
    const vv = window.visualViewport;
    const layout = Math.max(window.innerHeight || 0, document.documentElement.clientHeight || 0);
    const visual = vv ? vv.height : layout;
    const teclado = (layout - visual) > TECLADO_UMBRAL;

    document.body.classList.toggle('problog-teclado', teclado);
    cont.style.paddingBottom = Math.round((teclado ? 0 : reserva) + (teclado ? 8 : 14)) + 'px';
}

// Escribe donde está el cursor y deja el foco dentro.
function insertarEnContenido(texto) {
    if (!contenidoEl) return;
    const ini = typeof contenidoEl.selectionStart === 'number'
        ? contenidoEl.selectionStart : contenidoEl.value.length;
    const fin = typeof contenidoEl.selectionEnd === 'number' ? contenidoEl.selectionEnd : ini;
    contenidoEl.value = contenidoEl.value.slice(0, ini) + texto + contenidoEl.value.slice(fin);
    const pos = ini + texto.length;
    try { contenidoEl.setSelectionRange(pos, pos); } catch (e) { /* da igual */ }
    contenidoEl.focus();
    actualizarContador();
    ajustarAltoContenido();
}

// Icono de imagen: se elige el archivo y se inserta su etiqueta en el texto. El
// archivo se sube al publicar (o al guardar los cambios).
function anadirImagen() {
    if (!contenidoEl || !archivoEl) return;
    if (contarImagenes() >= MAX_IMAGENES) {
        showError('Máximo ' + MAX_IMAGENES + ' imágenes por publicación.');
        return;
    }
    archivoEl.value = '';   // permite volver a elegir el mismo archivo
    archivoEl.click();
}

function alElegirImagen() {
    const file = archivoEl && archivoEl.files && archivoEl.files[0];
    if (!file) return;
    if (contarImagenes() >= MAX_IMAGENES) {
        showError('Máximo ' + MAX_IMAGENES + ' imágenes por publicación.');
        return;
    }
    // Validar tipo y tamaño antes de nada: el backend corta en 10 MB (multer) y
    // responde un 500 genérico, sin decir que el problema era el archivo.
    const problema = errorDeImagen(file);
    if (problema) {
        showError(problema);
        archivoEl.value = '';
        return;
    }
    const nombre = nombreUnico(file.name);
    imagenesLocales.set(nombre, { file: file, previewUrl: URL.createObjectURL(file) });
    insertarEnContenido('<image>' + nombre + '</image>');
}

// ============================================================
// FORMATO LIGERO: LOS ICONOS DE MARKDOWN
// ------------------------------------------------------------
// Cada icono escribe sus marcas sobre lo que esté seleccionado (o en el punto
// del cursor). Son las mismas marcas que luego interpreta renderMarkdown().
// ============================================================
const ENVUELTOS = {
    negrita: { antes: '**', despues: '**' },
    cursiva: { antes: '*', despues: '*' },
    enlace: { antes: '[', despues: '](url)' }
};
// Las alineaciones se quitan entre sí: poner «centro» donde había «derecha»
// cambia la marca, no la acumula.
const ALINEACIONES = [':izq: ', ':centro: ', ':der: ', ':just: '];
const PREFIJOS = {
    titulo: { marca: '# ', reemplaza: [] },
    lista: { marca: '- ', reemplaza: ['* ', '+ ', '1. '] },
    'lista-numerada': { marca: '1. ', reemplaza: ['- ', '* ', '+ '] },
    cita: { marca: '> ', reemplaza: [] },
    'alinear-izquierda': { marca: ':izq: ', reemplaza: ALINEACIONES },
    'alinear-centro': { marca: ':centro: ', reemplaza: ALINEACIONES },
    'alinear-derecha': { marca: ':der: ', reemplaza: ALINEACIONES },
    'alinear-justificar': { marca: ':just: ', reemplaza: ALINEACIONES }
};

function seleccionActual() {
    const v = contenidoEl ? contenidoEl.value : '';
    const ini = (contenidoEl && typeof contenidoEl.selectionStart === 'number')
        ? contenidoEl.selectionStart : v.length;
    const fin = (contenidoEl && typeof contenidoEl.selectionEnd === 'number')
        ? contenidoEl.selectionEnd : ini;
    return { ini: Math.min(ini, fin), fin: Math.max(ini, fin) };
}

// Pone las marcas alrededor de la selección y deja el cursor dentro.
function envolverSeleccion(antes, despues) {
    if (!contenidoEl) return;
    const { ini, fin } = seleccionActual();
    const elegido = contenidoEl.value.slice(ini, fin);
    contenidoEl.value = contenidoEl.value.slice(0, ini) + antes + elegido + despues
        + contenidoEl.value.slice(fin);
    const dentro = ini + antes.length;
    contenidoEl.focus();
    try {
        if (despues === '](url)') {
            // En un enlace se selecciona la palabra «url» para escribirla encima.
            contenidoEl.setSelectionRange(dentro + elegido.length + 2, dentro + elegido.length + 5);
        } else if (elegido) {
            contenidoEl.setSelectionRange(dentro, dentro + elegido.length);
        } else {
            contenidoEl.setSelectionRange(dentro, dentro);
        }
    } catch (e) { /* da igual */ }
    actualizarContador();
    ajustarAltoContenido();
}

// Pone (o quita) un prefijo al principio de las líneas tocadas por la selección.
// `reemplaza` son los prefijos del mismo tipo que se quitan antes (pasar de una
// lista con viñetas a una numerada cambia la marca, no la pone delante).
function prefijarLineas(prefijo, reemplaza) {
    if (!contenidoEl) return;
    const { ini, fin } = seleccionActual();
    const valor = contenidoEl.value;
    const desde = valor.lastIndexOf('\n', ini - 1) + 1;
    let hasta = valor.indexOf('\n', fin);
    if (hasta === -1) hasta = valor.length;

    const lineas = valor.slice(desde, hasta).split('\n');
    // Si todas ya lo llevan, el icono lo quita (así se puede alternar).
    const todas = lineas.every((l) => l.startsWith(prefijo));
    const otras = reemplaza || [];
    const nuevas = lineas.map((l) => {
        if (todas) return l.slice(prefijo.length);
        let base = l;
        otras.forEach((p) => { if (base.startsWith(p)) base = base.slice(p.length); });
        return base.startsWith(prefijo) ? base : prefijo + base;
    });
    const bloque = nuevas.join('\n');

    contenidoEl.value = valor.slice(0, desde) + bloque + valor.slice(hasta);
    contenidoEl.focus();
    try { contenidoEl.setSelectionRange(desde, desde + bloque.length); } catch (e) { /* da igual */ }
    actualizarContador();
    ajustarAltoContenido();
}

// Marcas que van en su propia línea (`---` y `:fila:`): se colocan con una línea
// en blanco antes y después, y el cursor queda debajo listo para seguir (para
// «En fila», ahí van las imágenes que van juntas).
function insertarMarcaBloque(marca) {
    if (!contenidoEl) return;
    const { ini, fin } = seleccionActual();
    const valor = contenidoEl.value;
    const antes = valor.slice(0, ini).replace(/\n+$/, '');
    const despues = valor.slice(fin).replace(/^\n+/, '');
    contenidoEl.value = (antes ? antes + '\n\n' : '') + marca + '\n\n' + despues;
    const pos = (antes ? antes.length + 2 : 0) + marca.length + 1;
    contenidoEl.focus();
    try { contenidoEl.setSelectionRange(pos, pos); } catch (e) { /* da igual */ }
    actualizarContador();
    ajustarAltoContenido();
}

function aplicarFormato(tipo) {
    if (!contenidoEl) return;
    if (tipo === 'regla') { insertarMarcaBloque('---'); return; }
    if (tipo === 'fila') { insertarMarcaBloque(':fila:'); return; }
    const pref = PREFIJOS[tipo];
    if (pref) { prefijarLineas(pref.marca, pref.reemplaza); return; }
    const env = ENVUELTOS[tipo];
    if (env) envolverSeleccion(env.antes, env.despues);
}

// ¿El editor está completamente vacío? Solo entonces es seguro reiniciarlo:
// mirar únicamente el contenido borraba el título y las etiquetas que el autor
// ya había escrito pero cuyo texto todavía estaba vacío.
function editorVacio() {
    const titulo = (tituloEl && tituloEl.value || '').trim();
    const etiquetas = (etiquetasEl && etiquetasEl.value || '').trim();
    const contenido = (contenidoEl && contenidoEl.value || '').trim();
    return !titulo && !etiquetas && !contenido
        && imagenesLocales.size === 0 && imagenesGuardadas.size === 0;
}

function limpiarEditor() {
    imagenesLocales.forEach((img) => { if (img.previewUrl) URL.revokeObjectURL(img.previewUrl); });
    imagenesLocales = new Map();
    imagenesGuardadas = new Map();
    portadaNombre = null;
    editandoId = null;
    estadoActual = 'publicado';   // al crear se publica
    if (contenidoEl) contenidoEl.value = '';
    if (tituloEl) tituloEl.value = '';
    if (etiquetasEl) etiquetasEl.value = '';
    const publicado = /** @type {HTMLInputElement | null} */ (document.querySelector('input[name="problog-estado"][value="publicado"]'));
    if (publicado) publicado.checked = true;
    if (guardarBtn) guardarBtn.textContent = 'Crear Problog';
    actualizarContador();
    ajustarAltoContenido();
}

// Del texto a los bloques que entiende el servidor, más los archivos a subir y
// los slots de imágenes guardadas que han dejado de usarse.
function construirDesdeTexto() {
    const tramos = analizarContenido(contenidoEl ? contenidoEl.value : '');
    const salida = [];
    const archivos = [];              // { slot, file }
    const urls = [];                  // slot -> url (local o guardada)
    const usados = new Set();
    const vistos = new Set();
    const usadosAlFinal = new Set();
    const slotPorNombre = new Map();   // nombre de la etiqueta -> slot resuelto

    // Primero se reservan los slots de las imágenes que ya estaban guardadas:
    // conservan el suyo, así no hay que volver a subirlas aunque el autor las
    // mueva de sitio en el texto.
    tramos.forEach((t) => {
        if (t.tipo !== 'imagen') return;
        const g = imagenesGuardadas.get(t.nombre);
        if (g) usados.add(g.slot);
    });

    let cursor = 0;
    const siguienteLibre = () => {
        while (cursor < MAX_IMAGENES && usados.has(cursor)) cursor++;
        if (cursor >= MAX_IMAGENES) return -1;
        usados.add(cursor);
        return cursor;
    };

    tramos.forEach((t) => {
        if (t.tipo === 'texto') {
            salida.push({ tipo: 'texto', contenido: t.contenido });
            return;
        }
        // Una etiqueta repetida es una sola imagen.
        if (vistos.has(t.nombre)) return;
        vistos.add(t.nombre);
        const guardada = imagenesGuardadas.get(t.nombre);
        if (guardada) {
            usadosAlFinal.add(guardada.slot);
            slotPorNombre.set(t.nombre, guardada.slot);
            salida.push({ tipo: 'imagen', slot: guardada.slot, pie: guardada.pie || '' });
            urls[guardada.slot] = guardada.url;
            return;
        }
        const local = imagenesLocales.get(t.nombre);
        if (!local) return;   // etiqueta sin archivo: se ignora
        const slot = siguienteLibre();
        if (slot === -1) return;   // ya no quedan slots libres
        usadosAlFinal.add(slot);
        slotPorNombre.set(t.nombre, slot);
        salida.push({ tipo: 'imagen', slot: slot, pie: '' });
        archivos.push({ slot: slot, file: local.file });
        urls[slot] = local.previewUrl;
    });

    // Imágenes guardadas que ya no están en el texto: el servidor las borra.
    const eliminar = [];
    imagenesGuardadas.forEach((g) => {
        if (!usadosAlFinal.has(g.slot)) eliminar.push(g.slot);
    });

    // La portada viaja como slot. Si la imagen elegida ya no está (o no hay
    // ninguna), se manda null y el servidor cae a la primera que haya.
    const portadaSlot = (portadaNombre && slotPorNombre.has(portadaNombre))
        ? slotPorNombre.get(portadaNombre) : null;

    return { bloques: salida, archivos: archivos, eliminar: eliminar, urls: urls, portadaSlot: portadaSlot };
}


// ============================================================
// GUARDAR (crear o actualizar)
// ============================================================
async function guardar(e) {
    if (e) e.preventDefault();
    if (guardando) return;

    const titulo = (tituloEl && tituloEl.value || '').trim();
    if (!titulo) {
        showError('La publicación necesita un título.');
        if (tituloEl) tituloEl.focus();
        return;
    }
    // Tope de texto (MAX_TEXTO): evita enviar una publicación enorme que el
    // servidor rechazaría o tardaría una eternidad en procesar.
    if (contenidoEl && contenidoEl.value.length > MAX_TEXTO) {
        showError('La publicación es demasiado larga (' + contenidoEl.value.length +
            ' caracteres). El máximo son ' + MAX_TEXTO + '.');
        return;
    }

    // El texto del marco se convierte en los bloques que espera el servidor.
    const { bloques: limpios, archivos, eliminar, portadaSlot } = construirDesdeTexto();
    if (limpios.length === 0) {
        showError('Escribe algo o añade una imagen.');
        return;
    }

    const formData = new FormData();
    formData.append('titulo', titulo);
    formData.append('bloques', JSON.stringify(limpios));
    formData.append('etiquetas', (etiquetasEl && etiquetasEl.value || '').trim());
    // Estado: el selector se quitó de la interfaz, así que al EDITAR se conserva
    // el que ya tenía la publicación (antes se reenviaba siempre 'publicado' y
    // un borrador se publicaba solo con abrirlo y guardar). Al crear, publicado.
    const estadoSel = /** @type {HTMLInputElement | null} */ (document.querySelector('input[name="problog-estado"]:checked'));
    formData.append('estado', estadoSel ? estadoSel.value : estadoActual);
    // Cuál de las imágenes va de portada (el servidor cae a la primera si no
    // llega o si esa imagen ya no está).
    if (portadaSlot !== null) formData.append('portada_slot', String(portadaSlot));
    const esEdicion = !!editandoId;
    if (esEdicion) {
        // Slots cuyas imágenes guardadas ya no están en el texto: el servidor
        // las borra (si no, quedarían huérfanas en Cloudinary).
        formData.append('imagenes_a_eliminar', JSON.stringify(eliminar));
    }
    // Los archivos nuevos van por slot, igual que en un Cavent. Las imágenes que
    // ya estaban guardadas no se reenvían: conservan su slot.
    archivos.forEach((a) => formData.append('imagen_' + a.slot, a.file));

    const url = esEdicion ? API_BASE_URL + '/problogs/' + editandoId : API_BASE_URL + '/problogs';

    guardando = true;
    if (guardarBtn) { guardarBtn.disabled = true; guardarBtn.textContent = 'Guardando…'; }
    try {
        const token = getAuthToken();
        const res = await fetch(url, {
            method: esEdicion ? 'PUT' : 'POST',
            credentials: 'include',
            headers: token ? { Authorization: 'Bearer ' + token } : {},
            body: formData
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) {
            // Escritura con fetch crudo (FormData): hay que cerrar la sesión a
            // mano, como hace apiRequest, o la app se queda "dentro" con un error.
            cerrarSesionLocal();
            showError('Sesión expirada. Vuelve a iniciar sesión.');
        } else if (data && data.success) {
            showSuccess(data.message || (esEdicion ? 'Publicación actualizada.' : 'Publicación guardada.'));
            limpiarEditor();
            feedCargado = false;      // el feed se recargará al abrir la sección
            if (esEdicion) {
                // Al terminar de editar se vuelve a donde estaba (Problogs).
                volverDesdeIcono();
            }
        } else {
            showError((data && data.error) || 'No se pudo guardar la publicación.');
        }
    } catch (err) {
        debugLog.error('Error guardando problog:', err);
        showError('Error de conexión al guardar.');
    } finally {
        guardando = false;
        if (guardarBtn) {
            guardarBtn.disabled = false;
            guardarBtn.textContent = editandoId ? 'Guardar cambios' : 'Crear Problog';
        }
    }
}

// ============================================================
// CARGAR UNA PUBLICACIÓN EN EL EDITOR
// ============================================================
function cargarParaEditar(p) {
    if (!p || !p.id) return;
    // Se sueltan las imágenes locales de la edición anterior.
    imagenesLocales.forEach((img) => { if (img.previewUrl) URL.revokeObjectURL(img.previewUrl); });
    imagenesLocales = new Map();
    imagenesGuardadas = new Map();
    editandoId = p.id;

    if (tituloEl) tituloEl.value = decodeHTMLEntities(p.titulo || '');
    if (etiquetasEl) etiquetasEl.value = decodeHTMLEntities(p.etiquetas || '');
    const valor = (p.estado === 'borrador') ? 'borrador' : 'publicado';
    // Sin selector de estado en la interfaz, el estado de la publicación se
    // recuerda para reenviarlo igual al guardar los cambios.
    estadoActual = valor;
    const radio = /** @type {HTMLInputElement | null} */ (document.querySelector('input[name="problog-estado"][value="' + valor + '"]'));
    if (radio) radio.checked = true;

    // Los bloques vuelven al editor como texto: cada imagen, con su etiqueta y
    // el nombre de archivo sacado de su URL, para que al guardar conserve su slot.
    const imagenes = p.imagenes || [];
    const partes = [];
    /** @type {string | null} */ let nombrePortada = null;
    (p.bloques || []).forEach((b) => {
        if (b.tipo === 'texto') {
            if ((b.contenido || '').trim()) partes.push(b.contenido);
            return;
        }
        const url = imagenes[b.slot] || '';
        if (!url) return;
        const nombre = nombreUnico(nombreDeUrl(url));
        imagenesGuardadas.set(nombre, { slot: b.slot, url: url, pie: b.pie || '' });
        if (p.portada_slot != null && Number(p.portada_slot) === b.slot) nombrePortada = nombre;
        partes.push('<image>' + nombre + '</image>');
    });
    if (contenidoEl) contenidoEl.value = partes.join('\n\n');
    // La portada guardada se recupera por su slot; si no hay, los cuadros eligen
    // la primera por defecto.
    portadaNombre = nombrePortada;

    if (guardarBtn) guardarBtn.textContent = 'Guardar cambios';
    actualizarContador();
    ajustarAltoContenido();

    // Abre el panel de creación en la pestaña Problogs, dejando preparada la
    // flecha de volver para regresar a Problogs al terminar.
    abrirCrearDesdeIcono();
    document.getElementById('tab-problogs')?.click();
    // El panel tarda en verse (transición de sección): el alto del marco se mide
    // en cuanto el editor tenga layout, no aquí (scrollHeight aún vale 0 y el
    // texto quedaría cortado en el mínimo de 260px).
    ajustarAltoContenidoCuandoSePueda();
}

// ============================================================
// ELIMINAR
// ============================================================
async function eliminarProblog(id, titulo) {
    const ok = await showConfirm('¿Eliminar la publicación «' + (titulo || '') + '»? No se puede deshacer.');
    if (!ok) return;
    try {
        const token = getAuthToken();
        const res = await fetch(API_BASE_URL + '/problogs/' + id, {
            method: 'DELETE',
            credentials: 'include',
            headers: token ? { Authorization: 'Bearer ' + token } : {}
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) {
            cerrarSesionLocal();
            showError('Sesión expirada. Vuelve a iniciar sesión.');
        } else if (data && data.success) {
            showSuccess('Publicación eliminada.');
            feedCargado = false;
            cerrarLectura();
            cargarFeed();
            refrescarVistaPreviaPerfil();
        } else {
            showError((data && data.error) || 'No se pudo eliminar.');
        }
    } catch (err) {
        debugLog.error('Error eliminando problog:', err);
        showError('Error de conexión al eliminar.');
    }
}

// ============================================================
// LIKES Y COMENTARIOS
// ============================================================
// Los iconos NO llevan width/height propios: el tamaño lo fija el CSS con
// `--problog-icono`. Así el mismo icono sirve para la fila de marcadores (más
// grande, que es donde se pulsa en el móvil) y para el corazón de cada
// comentario, que va más pequeño.
const ICONO_CORAZON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1L12 21l7.7-7.6 1.1-1a5.5 5.5 0 0 0 0-7.8z"/></svg>';
const ICONO_COMENTARIO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.5 8.5 0 0 1-3.8-.9L3 21l1.9-5.2A8.4 8.4 0 0 1 12 3.1a8.4 8.4 0 0 1 9 8.4z"/></svg>';
// Rebloguear: las dos flechas en bucle.
const ICONO_REBLOG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>';

// Fila de likes, comentarios y reblogueos. La misma en la tarjeta y en la vista
// de lectura.
function socialHTML(p) {
    const liked = !!p.liked;
    const reblogueado = !!p.reblogged;
    // El corazón va RELLENO si ya di like, igual que queda tras pulsarlo: si no,
    // el mismo estado se vería distinto antes y después de tocar sin motivo.
    const corazon = ICONO_CORAZON.replace('fill="none"', 'fill="' + (liked ? 'currentColor' : 'none') + '"');
    return `
        <div class="problog-social">
            <button type="button" class="problog-social-btn${liked ? ' liked' : ''}" data-problog-like="${p.id}" aria-pressed="${liked ? 'true' : 'false'}" title="Me gusta">
                <span class="problog-social-icono">${corazon}</span><span class="problog-social-num">${p.likes_count || 0}</span>
            </button>
            <button type="button" class="problog-social-btn" data-problog-comentar="${p.id}" title="Comentarios">
                <span class="problog-social-icono">${ICONO_COMENTARIO}</span><span class="problog-social-num">${p.comentarios_count || 0}</span>
            </button>
            <button type="button" class="problog-social-btn${reblogueado ? ' reblogueado' : ''}" data-problog-reblog="${p.id}" aria-pressed="${reblogueado ? 'true' : 'false'}" title="Rebloguear">
                <span class="problog-social-icono">${ICONO_REBLOG}</span><span class="problog-social-num">${p.reblogs_count || 0}</span>
            </button>
        </div>`;
}

// El servidor decide el estado final (es un toggle) y aquí se refleja en TODOS
// los botones de esa publicación: la misma puede estar visible en la tarjeta y
// en la vista de lectura a la vez, y no deben quedar descuadrados.
async function alternarLike(id) {
    try {
        const res = await apiRequest('/problogs/' + id + '/like', { method: 'POST' });
        if (!res || res.success === false) {
            showError((res && res.error) || 'No se pudo dar me gusta.');
            return;
        }
        document.querySelectorAll('[data-problog-like="' + id + '"]').forEach((b) => {
            b.classList.toggle('liked', !!res.liked);
            b.setAttribute('aria-pressed', res.liked ? 'true' : 'false');
            const num = b.querySelector('.problog-social-num');
            if (num) num.textContent = res.likes_count;
            const svg = b.querySelector('svg');
            if (svg) svg.setAttribute('fill', res.liked ? 'currentColor' : 'none');
        });
    } catch (err) {
        debugLog.error('Error dando like a problog:', err);
        showError('Error de conexión.');
    }
}

// Rebloguear: mismo mecanismo que el like (el servidor decide el estado final y
// aquí se refleja en todos los botones de esa publicación).
async function alternarReblog(id) {
    try {
        const res = await apiRequest('/problogs/' + id + '/reblog', { method: 'POST' });
        if (!res || res.success === false) {
            showError((res && res.error) || 'No se pudo rebloguear.');
            return;
        }
        document.querySelectorAll('[data-problog-reblog="' + id + '"]').forEach((b) => {
            b.classList.toggle('reblogueado', !!res.reblogged);
            b.setAttribute('aria-pressed', res.reblogged ? 'true' : 'false');
            const num = b.querySelector('.problog-social-num');
            if (num) num.textContent = res.reblogs_count;
        });
    } catch (err) {
        debugLog.error('Error reblogueando problog:', err);
        showError('Error de conexión.');
    }
}

// ============================================================
// FEED
// ============================================================
// `conAcciones` fuerza si la tarjeta se pinta como propia (estado + editar/borrar).
// Por defecto lo decide el filtro del feed; la pestaña Problogs del perfil lo pasa
// explícito, porque ahí las publicaciones son tuyas aunque el filtro sea el público.
function tarjetaProblog(p, conAcciones) {
    const propias = !!conAcciones;
    const imagenes = p.imagenes || [];
    // La portada que eligió el autor; si no hay (o su imagen desapareció), la
    // primera que tenga la publicación.
    const portada = (p.portada_slot != null && imagenes[Number(p.portada_slot)])
        ? imagenes[Number(p.portada_slot)]
        : (imagenes.find((u) => !!u) || '');
    const autor = p.nombre_artista || 'Artista';
    const avatar = avatarHTML(p, 'problog-card-avatar');

    // Extracto: el primer bloque de texto, sin las marcas de formato.
    let extracto = '';
    const primerTexto = (p.bloques || []).find((b) => b.tipo === 'texto');
    if (primerTexto) {
        const t = sinFormato(primerTexto.contenido);
        extracto = t.length > 160 ? t.slice(0, 160) + '…' : t;
    }

    // En "Mías" se marca el estado SOLO cuando es borrador: el "Publicado" no
    // aporta nada (todo lo que sale en el feed está publicado) y estorbaba al
    // lado del título.
    const esBorrador = p.estado === 'borrador';
    const estadoHTML = (propias && esBorrador)
        ? '<span class="problog-card-estado problog-card-estado-borrador">Borrador</span>'
        : '';
    // Iconos de editar/eliminar, que van junto al tiempo en la fila de autoría.
    const accionesHTML = propias ? accionesIconosHTML(p) : '';

    return `
        <article class="problog-card" data-id="${p.id}">
            <!-- Autoría en lo más alto, por ENCIMA de la portada: avatar, nombre
                 y el tiempo que lleva publicada. -->
            <div class="problog-card-autoria${portada ? ' con-portada' : ''}">
                ${avatar}
                <span class="problog-card-autor">${renderText(autor)}</span>
                <span class="problog-card-fecha">${escapeHtml(tiempoTranscurrido(p.created_at))}</span>
                ${accionesHTML}
            </div>
            ${portada ? `<div class="problog-card-portada"><img src="${safeImgUrl(cloudinaryUrl(portada, 600))}"
                srcset="${srcsetCloudinary(portada, ANCHOS_PORTADA)}"
                sizes="(max-width: 600px) 100vw, 520px" alt="" loading="eager" decoding="async"></div>` : ''}
            <div class="problog-card-cuerpo">
                <div class="problog-card-cabecera">
                    <h3 class="problog-card-titulo">${renderText(p.titulo)}</h3>
                    ${estadoHTML}
                </div>
                ${extracto ? `<p class="problog-card-extracto">${renderText(extracto)}</p>` : ''}
                ${socialHTML(p)}
            </div>
        </article>`;
}

// Carga una página del feed público. `reemplazar` = true para la primera y false
// para ir añadiendo al final (scroll infinito).
async function cargarPagina(pagina, reemplazar) {
    if (!feedEl || cargandoFeed) return;
    cargandoFeed = true;
    if (masBtn && !reemplazar) masBtn.textContent = 'Cargando…';
    try {
        const data = await apiRequest('/problogs?page=' + pagina + '&limit=' + POR_PAGINA);
        // apiRequest NO lanza: devuelve {success:false} cuando falla. Sin esta
        // comprobación la lista vacía se pintaba como "todavía no hay
        // publicaciones", que es un mensaje falso (sí las hay: falló la carga).
        if (!data || data.success === false) {
            if (reemplazar) {
                feedEl.innerHTML = '<p class="problogs-vacio">No se pudieron cargar las publicaciones.</p>';
            }
            hayMasFeed = false;
            return;
        }
        const lista = (data && data.problogs) || [];
        const total = (data && data.total) || 0;
        // OJO: no vale `lista.map(tarjetaProblog)`, porque map le pasa el ÍNDICE
        // como segundo argumento y acabaría decidiendo las acciones por el
        // número de tarjeta (la primera sin acciones y el resto como propias
        // aunque fueran de otros).
        const html = lista.map((p) => tarjetaProblog(p)).join('');

        if (reemplazar) {
            if (!lista.length) {
                feedEl.innerHTML = '<p class="problogs-vacio">Todavía no hay publicaciones. ¡Sé el primero en contar tu proceso!</p>';
            } else {
                feedEl.innerHTML = html;
            }
            paginaFeed = 1;
        } else if (html) {
            // Se AÑADE al final en vez de re-pintar: así no se pierde el scroll
            // ni se vuelven a cargar las imágenes ya visibles.
            feedEl.insertAdjacentHTML('beforeend', html);
            paginaFeed = pagina;
        }
        // El total lo da el servidor, así que se sabe si quedan más sin probar
        // pidiendo una página de más.
        hayMasFeed = pagina * POR_PAGINA < total;
        feedCargado = true;
    } catch (err) {
        debugLog.error('Error cargando problogs:', err);
        if (reemplazar) feedEl.innerHTML = '<p class="problogs-vacio">No se pudieron cargar las publicaciones.</p>';
        hayMasFeed = false;
    } finally {
        cargandoFeed = false;
        if (masBtn) masBtn.textContent = 'Cargar más';
        actualizarBotonMas();
    }
}

// Esqueleto del feed: la FORMA de las tarjetas, en vez de un texto «Cargando publicaciones…»
// que aparece y desaparece. Suena solo la primera vez (la precarga del observador lo evita
// casi siempre) y dura lo que la petición. (2026-10-18)
function esqueletoFeed() {
    return '<div class="problogs-esqueleto" role="status">' +
        '<span class="visually-hidden">Cargando publicaciones…</span>' +
        '<div class="problogs-esqueleto-tarjeta"></div>'.repeat(3) +
        '</div>';
}

function cargarFeed() {
    if (!feedEl) return;
    // Solo se enseña el esqueleto si NO hay tarjetas ya pintadas: si las hay, se refresca por
    // debajo sin borrarlas. Antes se vaciaba siempre, y el feed parpadeaba cada vez que se
    // volvía a abrir la sección aunque las publicaciones ya estuvieran cargadas.
    if (!feedEl.querySelector('.problog-card')) feedEl.innerHTML = esqueletoFeed();
    actualizarBotonMas();
    return cargarPagina(1, true);
}

function actualizarBotonMas() {
    if (masBtn) masBtn.classList.toggle('hidden', !hayMasFeed);
}

// Al acercarse al botón se carga la siguiente página sola (scroll infinito).
// El botón sigue ahí como respaldo: si el navegador no trae IntersectionObserver,
// el usuario puede pulsarlo. Se observa con margen para que la carga empiece
// antes de que llegue a verse.
function conectarObservadorFeed() {
    if (!masBtn || observadorFeed) return;
    if (typeof IntersectionObserver !== 'function') return;   // queda el botón
    observadorFeed = new IntersectionObserver((entradas) => {
        if (!entradas.some((e) => e.isIntersecting)) return;
        if (!hayMasFeed || cargandoFeed) return;
        if (detalleEl && !detalleEl.classList.contains('hidden')) return;  // leyendo
        cargarPagina(paginaFeed + 1, false);
    }, { rootMargin: '250px' });
    observadorFeed.observe(masBtn);
}

// Abre una publicación desde una notificación: deja la sección visible (si no lo
// estaba) y muestra su lectura.
export function abrirProblogDesdeNotificacion(id) {
    const num = parseInt(id, 10);
    if (!num) return;
    if (seccionEl && seccionEl.classList.contains('hidden')) toggleProblogs();
    abrirLectura(num);
}

// (cambiarFiltro() y modoMias se quitaron: dependían de los botones "Todas /
// Mías", que no existen en el HTML. El feed público es el único que se carga.)

// ============================================================
// FORMATO LIGERO: INTERPRETAR LAS MARCAS
// ------------------------------------------------------------
// Subconjunto pequeño y SEGURO: **negrita**, *cursiva*, `código`, títulos (#),
// listas (- y 1.), citas (>) y enlaces ([texto](https://…)).
//
// La clave de seguridad: el texto se escapa ANTES (renderText, igual que en el
// resto de la app) y solo después se cambian las marcas por etiquetas nuestras.
// Así lo único que puede llegar al DOM son estas etiquetas: si alguien escribe
// <script>, sale como texto.
// ============================================================
function renderLinea(html) {
    // El código se aparta para que sus asteriscos no se interpreten.
    const codigos = [];
    let t = html.replace(/`([^`]+)`/g, (m, c) => {
        codigos.push(c);
        return '\u0000' + (codigos.length - 1) + '\u0000';
    });

    t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    t = t.replace(/(^|[^_])_([^_\n]+)_/g, '$1<em>$2</em>');
    // Enlaces: solo http(s). Cualquier otro esquema se deja como texto.
    t = t.replace(/\[([^\]]*)\]\(([^)\s]+)\)/g, (m, texto, url) => {
        if (!/^https?:\/\//i.test(url.replace(/&amp;/g, '&'))) return m;
        return '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + texto + '</a>';
    });

    return t.replace(/\u0000(\d+)\u0000/g, (m, i) => '<code>' + codigos[Number(i)] + '</code>');
}

// Alineación por párrafo: :izq: / :centro: / :der: / :just: al principio de la
// línea. Sin marca, el texto va justificado (el estado normal del blog).
const ALINEADO_CLASE = {
    izq: 'problog-alineado-izquierda',
    centro: 'problog-alineado-centro',
    der: 'problog-alineado-derecha',
    just: 'problog-alineado-justificado'
};

function renderMarkdown(texto) {
    const lineas = renderText(texto).split('\n');
    const salida = [];
    let parrafo = [];
    let parrafoClase = null;
    /** @type {'ul' | 'ol' | null} */ let lista = null;   // 'ul' | 'ol'
    let cita = false;
    let alineacion = null;    // clase pendiente de aplicar al bloque

    const conClase = (tag, clase) => '<' + tag + (clase ? ' class="' + clase + '"' : '') + '>';

    const cerrarParrafo = () => {
        if (parrafo.length) {
            salida.push(conClase('p', parrafoClase) + parrafo.join('<br>') + '</p>');
            parrafo = [];
        }
        parrafoClase = null;
    };
    const cerrarLista = () => { if (lista) { salida.push('</' + lista + '>'); lista = null; } };
    const cerrarCita = () => { if (cita) { salida.push('</blockquote>'); cita = false; } };
    const cerrarTodo = () => { cerrarParrafo(); cerrarLista(); cerrarCita(); alineacion = null; };

    lineas.forEach((lineaOriginal) => {
        let linea = lineaOriginal;
        if (!linea.trim()) { cerrarTodo(); return; }   // línea en blanco: separa bloques

        // Alineación del bloque.
        let propia = false;
        const al = linea.match(/^\s*:(izq|centro|der|just):\s?/i);
        if (al) {
            alineacion = ALINEADO_CLASE[al[1].toLowerCase()];
            linea = linea.slice(al[0].length);
            propia = linea.trim().length > 0;
            if (!propia) return;   // la marca sola vale para lo que venga después
        }

        // Regla horizontal: --- (o *** o ___) en su propia línea.
        if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(linea)) {
            cerrarTodo();
            salida.push('<hr>');
            return;
        }

        const titulo = linea.match(/^\s{0,3}(#{1,3})\s+(.*)$/);
        if (titulo) {
            const clase = alineacion;
            cerrarTodo();
            const nivel = titulo[1].length + 2;   // # -> h3, ## -> h4, ### -> h5
            salida.push(conClase('h' + nivel, clase) + renderLinea(titulo[2].trim()) + '</h' + nivel + '>');
            return;
        }

        const vineta = linea.match(/^\s*[-*+]\s+(.*)$/);
        if (vineta) {
            const clase = alineacion;
            cerrarParrafo(); cerrarCita();
            if (lista !== 'ul') { cerrarLista(); salida.push('<ul>'); lista = 'ul'; }
            salida.push(conClase('li', clase) + renderLinea(vineta[1]) + '</li>');
            if (propia) alineacion = null;
            return;
        }

        const numerada = linea.match(/^\s*\d+[.)]\s+(.*)$/);
        if (numerada) {
            const clase = alineacion;
            cerrarParrafo(); cerrarCita();
            if (lista !== 'ol') { cerrarLista(); salida.push('<ol>'); lista = 'ol'; }
            salida.push(conClase('li', clase) + renderLinea(numerada[1]) + '</li>');
            if (propia) alineacion = null;
            return;
        }

        const citaLinea = linea.match(/^\s*(?:&gt;|>)\s?(.*)$/);
        if (citaLinea) {
            const clase = alineacion;
            cerrarParrafo(); cerrarLista();
            if (!cita) { salida.push('<blockquote>'); cita = true; }
            salida.push(conClase('p', clase) + renderLinea(citaLinea[1]) + '</p>');
            if (propia) alineacion = null;
            return;
        }

        cerrarLista(); cerrarCita();
        if (!parrafo.length) parrafoClase = alineacion;
        parrafo.push(renderLinea(linea));
        if (propia) alineacion = null;
    });

    cerrarTodo();
    return salida.join('');
}

// El mismo texto, pero sin marcas: para el extracto de la tarjeta del feed.
function sinFormato(texto) {
    return String(texto || '')
        .replace(/<image>[\s\S]*?<\/image>/gi, ' ')
        .replace(/^\s*(#{1,4}|[-*+]|\d+[.)]|>)\s+/gm, '')
        .replace(/:(?:izq|centro|der|just|fila|lado):/gi, ' ')
        .replace(/^\s*-{3,}\s*$/gm, ' ')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/[*_`]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

// ============================================================
// MAQUETACIÓN DEL CUERPO
// ------------------------------------------------------------
// Los bloques se convierten en «unidades»: cada imagen es una unidad y cada
// párrafo de texto también. Se separan por línea en blanco, así que un párrafo
// de varias líneas sigue siendo una sola unidad.
//
// La marca `:fila:` pone las dos unidades siguientes una al lado de la otra, y
// vale para cualquier mezcla: dos párrafos, un párrafo y una imagen, una imagen
// y un párrafo… Si lo que viene detrás son todo imágenes, se siguen agrupando
// de dos en dos (como una galería).
// ============================================================
function unidadesDeCuerpo(bloques) {
    const unidades = [];
    bloques.forEach((b) => {
        if (b.tipo !== 'texto') { unidades.push({ tipo: 'imagen', bloque: b }); return; }
        String(b.contenido || '').split(/\n[ \t]*\n/).forEach((parrafo) => {
            let texto = parrafo.trim();
            if (!texto) return;
            // La marca puede venir sola en su párrafo o pegada al texto.
            const marca = texto.match(/^:(fila|lado):\s*/i);
            if (marca) {
                if (marca[1].toLowerCase() === 'fila') unidades.push({ tipo: 'marca-fila' });
                texto = texto.slice(marca[0].length);
                if (!texto) return;
            }
            unidades.push({ tipo: 'texto', contenido: texto });
        });
    });
    return unidades;
}

function pintarCuerpo(bloques, imagenes) {
    const figura = (b) => {
        const url = imagenes[b.slot];
        if (!url) return '';   // el backend ya filtra estos, pero por si acaso
        // La imagen de lectura ocupaba TODO el ancho de su columna y se pedia SIEMPRE a 1080: en un
        // movil de 360px eso es bajar el triple de lo que se ve. Con `srcset` el navegador elige, y
        // `sizes` le dice el hueco real (la columna de lectura, que en escritorio esta limitada).
        return `
            <figure class="problog-lectura-figura">
                <img src="${safeImgUrl(cloudinaryUrl(url, 1080))}"
                     srcset="${srcsetCloudinary(url, ANCHOS_LECTURA)}"
                     sizes="(max-width: 900px) 100vw, 720px" alt="" loading="lazy" decoding="async">
                ${b.pie ? `<figcaption>${renderText(b.pie)}</figcaption>` : ''}
            </figure>`;
    };
    const dibujar = (u) => (u.tipo === 'imagen'
        ? figura(u.bloque)
        : `<div class="problog-lectura-texto">${renderMarkdown(u.contenido)}</div>`);

    const unidades = unidadesDeCuerpo(bloques);
    const html = [];
    let i = 0;
    while (i < unidades.length) {
        const u = unidades[i];
        if (u.tipo !== 'marca-fila') {
            html.push(dibujar(u));
            i++;
            continue;
        }
        // La fila se lleva las dos unidades siguientes; si son todo imágenes,
        // también las que sigan.
        const grupo = [];
        let soloImagenes = true;
        let j = i + 1;
        while (j < unidades.length && grupo.length < 2) {
            const s = unidades[j];
            if (s.tipo === 'marca-fila') break;
            if (s.tipo === 'texto') soloImagenes = false;
            grupo.push(s);
            j++;
        }
        if (soloImagenes) {
            while (j < unidades.length && unidades[j].tipo === 'imagen') { grupo.push(unidades[j]); j++; }
        }
        const dibujadas = grupo.map(dibujar).filter(Boolean);
        // Con una sola unidad no hay fila que hacer: se pinta normal.
        if (dibujadas.length > 1) html.push('<div class="problog-fila">' + dibujadas.join('') + '</div>');
        else if (dibujadas.length === 1) html.push(dibujadas[0]);
        i = j;
    }
    return html.join('');
}

// ============================================================
// VISTA DE LECTURA
// ============================================================
// `conAcciones` decide si se pintan los botones de editar/eliminar. Por defecto
// depende del filtro del feed; la vista previa los pide fuera aunque estés
// editando una publicación tuya.
// ============================================================
// COMENTARIOS DENTRO DE LA PUBLICACIÓN
// ------------------------------------------------------------
// En Problogs los comentarios NO usan el cajón de Cavents: van dentro de la
// propia publicación, justo debajo de la fila de likes/comentarios/reblogs, y
// los comentarios de la gente aparecen ahí mismo.
// ============================================================

function bloqueComentariosHTML(p) {
    return `
        <section class="problog-comentarios" data-problog-comentarios="${p.id}" aria-label="Comentarios">
            <h3 class="problog-comentarios-titulo">Comentarios <span class="problog-comentarios-cuenta" data-comentarios-cuenta>${p.comentarios_count || 0}</span></h3>
            <form class="problog-comentario-form" data-problog-comentario-form>
                <textarea class="problog-comentario-input" data-comentario-texto rows="2" maxlength="1000"
                    placeholder="Escribe un comentario…" aria-label="Escribe un comentario"></textarea>
                <div class="problog-comentario-acciones">
                    <button type="submit" class="problog-comentario-enviar">Comentar</button>
                </div>
            </form>
            <div class="problog-comentarios-lista" data-comentarios-lista>
                <p class="problogs-cargando">Cargando comentarios…</p>
            </div>
        </section>`;
}

function comentarioHTML(c, respuestas) {
    const autor = decodeHTMLEntities(c.autor_nombre || '') || 'Artista';
    const inicial = autor.trim().charAt(0).toUpperCase() || '?';
    const avatar = c.autor_foto
        ? `<img class="problog-comentario-avatar" style="--avatar-color:${c.autor_color || c.color_avatar || ''}" src="${safeImgUrl(cloudinaryUrl(c.autor_foto, 96))}"
                srcset="${srcsetCloudinary(c.autor_foto, [48, 96, 144])}"
                sizes="44px" decoding="async" loading="lazy" alt="">`
        : `<span class="problog-comentario-avatar">${escapeHtml(inicial)}</span>`;
    const liked = !!c.liked;
    // Mismo corazón que el like de la publicación (y misma regla: relleno si ya
    // lo he pulsado), pero el CSS lo pinta más pequeño aquí.
    const corazon = ICONO_CORAZON.replace('fill="none"', 'fill="' + (liked ? 'currentColor' : 'none') + '"');
    // Editar y borrar MI comentario. Aquí los comentarios los pinta este módulo (no el cajón de
    // comentarios.js, que es el de Cavents), así que los botones van aquí. `usuario_id` lo manda la API de
    // Problogs; si no viniera, no se ofrece nada (mejor no ofrecer que ofrecer y que el servidor lo rechace).
    const esMio = c.usuario_id !== null && c.usuario_id !== undefined
        && artistaActual && String(c.usuario_id) === String(artistaActual.id);
    const accionesPropias = esMio
        ? '<button type="button" class="problog-comentario-accion" data-comentario-editar="' + c.id + '">Editar</button>'
            + '<button type="button" class="problog-comentario-accion peligro" data-comentario-eliminar="' + c.id + '">Eliminar</button>'
        : '';
    // Rotulo «editado»: el backend ya lo guarda y lo devuelve (`editado`, problogController), pero
    // aqui no se pintaba y en el cajon de Cavents si. Misma clase, asi se ve igual en los dos. (2026-10-18)
    const rotuloEditado = c.editado ? '<span class="comentario-editado">editado</span>' : '';
    const hijos = (respuestas && respuestas.length)
        ? `<div class="problog-comentario-respuestas">${respuestas.map((r) => comentarioHTML(r, [])).join('')}</div>`
        : '';
    return `
        <div class="problog-comentario" data-comentario-id="${c.id}">
            ${avatar}
            <div class="problog-comentario-cuerpo">
                <div class="problog-comentario-cab">
                    <span class="problog-comentario-autor">${renderText(autor)}</span>
                    <span class="problog-comentario-fecha">${escapeHtml(tiempoTranscurrido(c.created_at))}</span>
                    ${rotuloEditado}
                </div>
                <p class="problog-comentario-texto">${renderText(c.texto || c.comentario)}</p>
                <div class="problog-comentario-fila">
                    <button type="button" class="problog-comentario-accion${liked ? ' liked' : ''}"
                        data-comentario-like="${c.id}" aria-pressed="${liked ? 'true' : 'false'}" title="Me gusta">
                        <span class="problog-comentario-corazon">${corazon}</span><span data-comentario-likes>${c.likes_count || 0}</span>
                    </button>
                    <button type="button" class="problog-comentario-accion" data-comentario-responder="${c.id}"
                        data-comentario-autor="${escapeHtml(autor)}">Responder</button>
                    ${accionesPropias}
                </div>
                ${hijos}
            </div>
        </div>`;
}

function seccionComentarios(id) {
    return document.querySelector('[data-problog-comentarios="' + id + '"]');
}

// ============================================================
// EDITAR Y BORRAR MI COMENTARIO (en la publicacion)
// ------------------------------------------------------------
// Mismo criterio que el cajon de Cavents (js/comentarios.js) y el mismo metodo que define el backend:
// PUT para editar (NO PATCH: con PATCH la peticion no casa con ninguna ruta y el cambio no se guarda, que es
// justo lo que se estaba viendo) y DELETE para borrar. Al terminar se RECARGA la lista desde el servidor, en
// vez de dejar en el navegador un estado propio que luego no coincide con lo guardado.
// ============================================================

function problogDeLaSeccion(el) {
    const seccion = el.closest('[data-problog-comentarios]');
    return seccion ? seccion.getAttribute('data-problog-comentarios') : null;
}

function empezarEdicionComentario(comentarioEl) {
    const texto = comentarioEl.querySelector('.problog-comentario-texto');
    if (!texto || comentarioEl.querySelector('.problog-comentario-editor')) return;
    const editor = document.createElement('div');
    editor.className = 'problog-comentario-editor';
    const campo = document.createElement('textarea');
    campo.className = 'problog-comentario-input';
    campo.rows = 2;
    campo.maxLength = 1000;
    campo.value = (texto.textContent || '').trim();
    const botones = document.createElement('div');
    botones.className = 'problog-comentario-editor-botones';
    botones.innerHTML = '<button type="button" class="problog-comentario-accion guardar" data-comentario-guardar-edicion>Guardar</button>'
        + '<button type="button" class="problog-comentario-accion" data-comentario-cancelar-edicion>Cancelar</button>';
    editor.appendChild(campo);
    editor.appendChild(botones);
    texto.replaceWith(editor);
    campo.focus();
}

async function guardarEdicionComentario(comentarioEl, comentarioId) {
    const campo = comentarioEl.querySelector('.problog-comentario-editor .problog-comentario-input');
    const texto = (campo ? campo.value : '').trim();
    if (!texto) { alert('El comentario no puede quedar vacío'); return; }
    const problogId = problogDeLaSeccion(comentarioEl);
    if (!problogId) return;
    const boton = comentarioEl.querySelector('[data-comentario-guardar-edicion]');
    if (boton) { boton.disabled = true; boton.textContent = 'Guardando…'; }
    try {
        await apiRequest('/problogs/' + problogId + '/comentarios/' + comentarioId, {
            method: 'PUT',
            body: JSON.stringify({ texto })
        });
        await cargarComentariosDeLaPublicacion(problogId);
    } catch (err) {
        debugLog.error('Error guardando el comentario:', err);
        if (boton) { boton.disabled = false; boton.textContent = 'Guardar'; }
        alert('No se pudo guardar el cambio');
    }
}

function pedirConfirmacionBorradoComentario(comentarioEl) {
    if (comentarioEl.querySelector('.problog-comentario-confirmar')) return;
    const cuerpo = comentarioEl.querySelector('.problog-comentario-cuerpo');
    if (!cuerpo) return;
    const caja = document.createElement('div');
    caja.className = 'problog-comentario-confirmar';
    caja.innerHTML = '<span>¿Eliminar este comentario?</span>'
        + '<button type="button" class="problog-comentario-accion peligro" data-comentario-borrar-si>Si, eliminar</button>'
        + '<button type="button" class="problog-comentario-accion" data-comentario-borrar-no>Cancelar</button>';
    cuerpo.appendChild(caja);
}

async function borrarComentarioDeLaPublicacion(comentarioEl, comentarioId) {
    const problogId = problogDeLaSeccion(comentarioEl);
    if (!problogId) return;
    const boton = comentarioEl.querySelector('[data-comentario-borrar-si]');
    if (boton) { boton.disabled = true; boton.textContent = 'Eliminando…'; }
    try {
        await apiRequest('/problogs/' + problogId + '/comentarios/' + comentarioId, { method: 'DELETE' });
        await cargarComentariosDeLaPublicacion(problogId);
    } catch (err) {
        debugLog.error('Error borrando el comentario:', err);
        if (boton) { boton.disabled = false; boton.textContent = 'Si, eliminar'; }
        alert('No se pudo eliminar el comentario');
    }
}

// Un solo enganche para los cuatro botones nuevos, con delegacion (los comentarios se repintan a cada rato,
// asi que enganchar boton a boton no serviria).
document.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    const editar = e.target.closest('[data-comentario-editar]');
    if (editar) {
        const comentarioEl = editar.closest('.problog-comentario');
        if (comentarioEl) empezarEdicionComentario(comentarioEl);
        return;
    }
    const guardar = e.target.closest('[data-comentario-guardar-edicion]');
    if (guardar) {
        const comentarioEl = guardar.closest('.problog-comentario');
        if (comentarioEl) guardarEdicionComentario(comentarioEl, comentarioEl.getAttribute('data-comentario-id'));
        return;
    }
    const cancelarEdicion = e.target.closest('[data-comentario-cancelar-edicion]');
    if (cancelarEdicion) {
        const problogId = problogDeLaSeccion(cancelarEdicion);
        if (problogId) cargarComentariosDeLaPublicacion(problogId);   // recargar: vuelve el texto de verdad
        return;
    }
    const eliminar = e.target.closest('[data-comentario-eliminar]');
    if (eliminar) {
        const comentarioEl = eliminar.closest('.problog-comentario');
        if (comentarioEl) pedirConfirmacionBorradoComentario(comentarioEl);
        return;
    }
    const borrarSi = e.target.closest('[data-comentario-borrar-si]');
    if (borrarSi) {
        const comentarioEl = borrarSi.closest('.problog-comentario');
        if (comentarioEl) borrarComentarioDeLaPublicacion(comentarioEl, comentarioEl.getAttribute('data-comentario-id'));
        return;
    }
    const borrarNo = e.target.closest('[data-comentario-borrar-no]');
    if (borrarNo) {
        const caja = borrarNo.closest('.problog-comentario-confirmar');
        if (caja) caja.remove();
    }
});

// ============================================================
// RESPONDER A UN COMENTARIO (barra de arriba)
// ------------------------------------------------------------
// Al pulsar «Responder» NO se contesta en el cajón de abajo: aparece una barra
// temporal justo debajo del menú principal (la primera pieza de la sección, fija
// arriba) con el subtítulo «Respondiendo a X», su propio input y los iconos de
// enviar y cancelar. Ahí escribe el usuario su respuesta. Al enviarla o
// cancelarla, la barra se oculta y el cajón de abajo vuelve a su estado normal.
// ============================================================
// LA BARRA DE RESPONDER Y EL TECLADO
// ------------------------------------------------------------
// Mismo criterio que el cajón de comentarios de Cavents (js/comentarios.js), que
// es el que funciona bien: se mide con `visualViewport` y se coloca el borde de
// abajo EN PÍXELES, sin fiarse de que el navegador encoja o no el layout.
//
// Y lo que faltaba: mientras el teclado está abierto, el MENÚ PRINCIPAL se oculta.
// El menú es lo que quedaba como aire entre la barra y el teclado (la barra se
// apoyaba encima del menú, y el menú, con el teclado abierto, no lo ocupa nadie).
// Cavents hace exactamente eso (`cajon-teclado` oculta el nav).
//
// ADEMÁS: no basta con los eventos. Se comprobó que hay casos en los que el
// teclado se cierra y el navegador NO avisa ni por `resize` de la ventana ni por
// `resize`/`scroll` del viewport visual: la barra se quedaba con el `bottom` de
// cuando el teclado estaba abierto y aparecía CORTADA (asomaba su parte de arriba,
// la de «Respondiendo a …»). Por eso, mientras la barra está abierta, se revisa la
// medida en cada fotograma. Es una lectura de propiedades y solo se toca el estilo
// si el valor cambia, así que no cuesta nada apreciable.
const TECLADO_UMBRAL_PROBLOGS = 120;

// Alto del viewport visual CON EL TECLADO CERRADO. Hace falta porque en algunos
// Android `innerHeight` también se encoge al abrirse el teclado, así que restarlo
// contra el alto visible daba casi 0 y la barra se quedaba arriba, con hueco. Se
// toma el mayor que se haya visto mientras la barra está abierta.
let altoReferenciaBarra = 0;
let bucleBarra = 0;

function ajustarBarraResponderAlTeclado() {
    const barra = barraResponder();
    if (!barra) return;
    // Las pruebas sustituyen `visualViewport` para reproducir el teclado: con esta
    // bandera se evita que sus avisos entren en bucle.
    if (window.__ignorarAjusteTeclado) return;
    const vv = window.__vvPrueba || window.visualViewport;
    const ventana = Math.max(window.innerHeight || 0, 0);
    if (!ventana) return;
    const pan = vv ? Math.max(0, Math.round(vv.offsetTop || 0)) : 0;
    const visH = vv && vv.height ? vv.height : ventana;
    // SEÑAL CLÁSICA de teclado: el viewport visual se ha encogido respecto a la
    // ventana (es lo que pasa cuando el navegador NO encoge el layout).
    const senalClasica = (ventana - visH) > TECLADO_UMBRAL_PROBLOGS;
    // ALTO DE REFERENCIA: el mayor que se haya visto del viewport VISUAL. Sirve para
    // los navegadores que SÍ encogen la ventana con el teclado (ahí `senalClasica` no
    // distingue nada).
    //
    // CLAVE: la referencia NUNCA baja mientras la barra está abierta o hay señal de
    // teclado. Antes bajaba en cuanto la caída era pequeña, y como el teclado se abre
    // ANIMADO (en pasos de pocos píxeles), cada paso bajaba la referencia: al final
    // valía lo mismo que el alto con el teclado puesto, el teclado dejaba de
    // detectarse y la barra saltaba entre su sitio de abajo (con hueco) y el de
    // arriba. Ese salto era a la vez el hueco y el temblor.
    //
    // Solo se deja bajar cuando la barra está CERRADA y no hay señal de teclado: así
    // un cambio de tamaño real de la ventana se absorbe y no se queda un valor viejo.
    const barraAbierta = !barra.classList.contains('hidden');
    if (visH > altoReferenciaBarra) altoReferenciaBarra = Math.round(visH);
    else if (!barraAbierta && !senalClasica) altoReferenciaBarra = Math.round(visH);
    const referencia = Math.max(altoReferenciaBarra, Math.round(visH));
    // ¿Hay teclado? Por la señal clásica, o porque la parte visible ha caído más de
    // un TERCIO de la ventana (un teclado ocupa mucho; un cambio de tamaño de ventana
    // o un ajuste del scroll del viewport visual son caídas pequeñas).
    const caida = Math.max(0, Math.round(referencia - visH));
    const tecladoAbierto = senalClasica
        || caida > Math.max(TECLADO_UMBRAL_PROBLOGS, Math.round(ventana / 3));
    document.body.classList.toggle('responder-teclado', tecladoAbierto);
    if (barra.classList.contains('hidden')) {
        barra.style.removeProperty('--barra-top');
        document.body.classList.remove('responder-subida');
        pararVigilanciaBarra();
        return;
    }
    // DÓNDE COLOCARLA. Sigue siendo `fixed` (no depende del scroll) y se coloca con
    // `top` EN PÍXELES, no con un `transform`: un `transform` sobre una pieza fija
    // puede acabar en una capa que el compositor mueve con retraso al scrollear, y eso
    // se ve como un temblor. `top` es una propiedad de layout: el navegador la pinta
    // en su sitio, sin capa aparte.
    //
    // El valor solo depende del viewport VISUAL (`pan` + su alto), nunca del scroll, así
    // que al desplazar la publicación NO se escribe nada. Eso es lo que garantiza que
    // no pueda temblar: si no se toca el estilo, no hay nada que pueda moverse.
    const r = barra.getBoundingClientRect();
    const altoBarra = Math.max(1, Math.round(r.height));
    const nav = document.getElementById('toggle-panel');
    const rn = nav ? nav.getBoundingClientRect() : null;
    const altoNav = rn && rn.height > 0 ? Math.round(rn.height) : 60;
    // Su borde de abajo tal y como está colocado por el CSS (encima del menú).
    const baseFija = ventana - altoNav;
    // Fondo de lo que se ve, en coordenadas de la pantalla.
    const fondoVisible = pan + Math.round(visH);
    // DÓNDE DEBE QUEDAR. Dos condiciones a la vez:
    //   - su borde de abajo no puede pasar del fondo de lo visible (si no, el teclado
    //     la tapa),
    //   - ni pasar del borde de arriba del MENÚ PRINCIPAL, que ahora se deja a la
    //     vista: antes se ocultaba y su franja quedaba vacía entre la barra y el
    //     teclado, que era el hueco que se veía. Con el menú a la vista, esa banda la
    //     ocupa él y la barra se apoya justo encima.
    const limite = Math.min(fondoVisible, baseFija);
    const nuevoTop = Math.max(0, Math.round(limite - altoBarra));
    // Si coincide con su sitio natural, no hay nada que recolocar: se deja el CSS.
    if (nuevoTop >= baseFija - altoBarra - 1) {
        barra.style.removeProperty('--barra-top');
        document.body.classList.remove('responder-subida');
        return;
    }
    // Solo se escribe si cambia de verdad (5px o más): así el ruido de ±2px de las
    // medidas del viewport visual no la mueve, pero sí se sigue la animación del
    // teclado (que va en pasos de ~20px).
    const actual = parseFloat(barra.style.getPropertyValue('--barra-top'));
    if (!Number.isFinite(actual) || Math.abs(actual - nuevoTop) >= 5) {
        barra.style.setProperty('--barra-top', nuevoTop + 'px');
    }
    // La clase solo cambia la barra al modo `top` (el menú ya NO se oculta).
    document.body.classList.add('responder-subida');
    void altoBarra;
}

// Mientras la barra está abierta se revisa la medida en cada fotograma, porque hay
// cierres de teclado que no avisan por ningún evento (ver la nota de arriba).
function vigilarBarraResponder() {
    cancelAnimationFrame(bucleBarra);
    const paso = () => {
        const barra = barraResponder();
        if (!barra || barra.classList.contains('hidden')) { bucleBarra = 0; return; }
        ajustarBarraResponderAlTeclado();
        bucleBarra = requestAnimationFrame(paso);
    };
    bucleBarra = requestAnimationFrame(paso);
}

function pararVigilanciaBarra() {
    cancelAnimationFrame(bucleBarra);
    bucleBarra = 0;
}

// Segundo recolocado de la barra (el teclado no aparece de golpe). Es una variable del
// modulo y no una propiedad de la funcion: asi el chequeo de tipos ve que existe.
/** @type {number | undefined} */
let timerRecolocarBarra;

// Después de abrir o cerrar la barra hay que recolocarla.
function recolocarBarraResponder() {
    ajustarBarraResponderAlTeclado();
    // Segundo intento: el teclado no aparece de golpe, así que se vuelve a mirar
    // cuando termina de abrirse (y al cerrarse).
    clearTimeout(timerRecolocarBarra);
    timerRecolocarBarra = setTimeout(ajustarBarraResponderAlTeclado, 350);
}

function barraResponder() {
    return document.getElementById('problog-responder-barra');
}

// La barra es fija (se queda a la vista con el teclado abierto), así que el hueco
// que tapa se devuelve como relleno arriba del bloque de la publicación.
function reservarHuecoDeLaBarra(abierta) {
    const detalle = document.getElementById('problogs-detalle');
    if (detalle) detalle.classList.toggle('con-barra-responder', !!abierta);
}

function dejarDeResponder(seccion) {
    if (seccion) delete seccion.dataset.comentarioPadre;
    const barra = barraResponder();
    reservarHuecoDeLaBarra(false);
    pararVigilanciaBarra();
    // Con la barra cerrada no hay desplazamiento de teclado que valga.
    if (barra) barra.style.removeProperty('--barra-top');
    document.body.classList.remove('responder-teclado', 'responder-subida');
    if (!barra) return;
    barra.classList.add('hidden');
    const id = document.getElementById('problog-responder-comentario-id');
    if (id) id.remove();
    const autor = barra.querySelector('[data-responder-autor]');
    if (autor) autor.textContent = '';
    const texto = /** @type {HTMLTextAreaElement | null} */ (document.getElementById('problog-responder-texto'));
    if (texto) texto.value = '';
}

function responderA(seccion, comentarioId, autor) {
    seccion.dataset.comentarioPadre = String(comentarioId);
    const barra = barraResponder();
    if (!barra) return;
    const nodoAutor = barra.querySelector('[data-responder-autor]');
    if (nodoAutor) nodoAutor.textContent = autor || 'este comentario';
    // El id del comentario al que se responde viaja en la propia barra: así no hay
    // que depender de ninguna variable global que se pueda quedar desfasada.
    let campo = /** @type {HTMLInputElement | null} */ (document.getElementById('problog-responder-comentario-id'));
    if (!campo) {
        campo = document.createElement('input');
        campo.type = 'hidden';
        campo.id = 'problog-responder-comentario-id';
        barra.appendChild(campo);
    }
    campo.value = String(comentarioId);
    barra.classList.remove('hidden');
    reservarHuecoDeLaBarra(true);
    // Se recoloca al momento y otra vez cuando el teclado acabe de abrirse.
    recolocarBarraResponder();
    // Y se vigila cada fotograma: hay cierres de teclado que no avisan por ningún
    // evento y la barra se quedaba con el `bottom` viejo (se veía cortada).
    vigilarBarraResponder();
    const texto = /** @type {HTMLTextAreaElement | null} */ (document.getElementById('problog-responder-texto'));
    if (texto) {
        texto.value = '';
        texto.focus({ preventScroll: true });
    }
}

// Los comentarios raíz van del MÁS RECIENTE al más antiguo (el que acabas de
// escribir aparece arriba del todo, debajo del cajón). Las respuestas NO se
// invierten: dentro de cada comentario se leen en el orden en que se escribieron,
// que es como tiene sentido una conversación.
function porFechaDesc(a, b) {
    const ta = Date.parse(a.created_at || '') || 0;
    const tb = Date.parse(b.created_at || '') || 0;
    if (tb !== ta) return tb - ta;   // si no hay fecha, se respeta el orden que llegó
    return 0;
}

// ============================================================
// SANGRADO DE LAS LÍNEAS INTERIORES
// ------------------------------------------------------------
// El cajón de escribir (su subrayado) y cada comentario (su separación) tienen
// que llegar de extremo a extremo, igual que la línea de arriba de la sección.
// Aquí se MIDE cuánto hay entre el borde de cada caja y el borde de la pantalla y
// se guarda en `--linea-sangria` (y `--linea-sangria-der` si difieren), que es lo
// que usan los pseudo-elementos que dibujan las líneas. Se mide en vez de
// calcularlo en CSS porque el navegador resolvía los porcentajes y márgenes de
// forma distinta en móvil y en escritorio (medido: la línea acababa con 24px de
// aire, o 24px de más), y porque no siempre está a la vista al pintar.
function ajustarAnchoCajasComentarios() {
    const seccion = document.querySelector('[data-problog-comentarios]');
    if (!seccion) return;
    const cajas = /** @type {NodeListOf<HTMLElement>} */ (seccion.querySelectorAll('.problog-comentario-form, .problog-comentario'));
    // Se quitan medidas que hubieran quedado aplicadas antes.
    cajas.forEach((caja) => {
        for (const prop of ['width', 'margin-left', 'margin-right']) {
            if (caja.style.getPropertyValue(prop)) caja.style.removeProperty(prop);
        }
    });
    // Cuánto tiene que salirse la línea por cada lado para llegar al extremo de la
    // pantalla: lo que hay entre el borde de la caja y el borde de la ventana. Se
    // mide (no se calcula en CSS) porque el navegador no da la misma respuesta en
    // móvil que en escritorio; con esto el pseudo-elemento se sale lo justo.
    const anchoVentana = document.documentElement.clientWidth;
    cajas.forEach((caja) => {
        const r = caja.getBoundingClientRect();
        const izq = Math.max(0, Math.round(r.left));
        const der = Math.max(0, Math.round(anchoVentana - r.right));
        caja.style.setProperty('--linea-sangria', izq + 'px');
        if (der !== izq) caja.style.setProperty('--linea-sangria-der', der + 'px');
        else caja.style.removeProperty('--linea-sangria-der');
    });
    // La línea del cajón va ENCIMA del botón «Comentar»: se mide el alto de esa
    // fila (más el hueco) y se deja esa distancia desde abajo.
    const cajon = /** @type {HTMLElement | null} */ (seccion.querySelector('.problog-comentario-form'));
    const acciones = cajon ? cajon.querySelector('.problog-comentario-acciones') : null;
    if (cajon && acciones) {
        const rc = cajon.getBoundingClientRect();
        const ra = acciones.getBoundingClientRect();
        const desdeAbajo = Math.max(0, Math.round(rc.bottom - ra.top));
        cajon.style.setProperty('--linea-cajon-abajo', desdeAbajo + 'px');
    }
    debugLog.log('[lineas comentarios] sangria calculada para ' + cajas.length + ' caja(s), ventana ' + anchoVentana);
}

// Al girar el móvil o cambiar el ancho de la ventana hay que volver a medir.
/** @type {number | undefined} */
let temporizadorAnchoComentarios;
window.addEventListener('resize', () => {
    if (!document.querySelector('[data-problog-comentarios]')) return;
    clearTimeout(temporizadorAnchoComentarios);
    temporizadorAnchoComentarios = setTimeout(ajustarAnchoCajasComentarios, 150);
});

// Al abrir una publicación se vuelve a medir al ancho real (el alto del cajón
// depende de su contenido, y el del textarea cambia según lo que se escriba).
document.addEventListener('input', (e) => {
    // El destino de un evento input puede no ser un elemento (document, window): sin
    // esta comprobacion, .closest lanzaria un TypeError.
    const objetivo = e.target instanceof Element ? e.target : null;
    if (!objetivo || !objetivo.closest('[data-comentario-texto]')) return;
    setTimeout(ajustarAnchoCajasComentarios, 40);
});

function pintarListaComentarios(seccion, comentarios) {
    const lista = seccion.querySelector('[data-comentarios-lista]');
    if (!lista) return;
    const cuenta = seccion.querySelector('[data-comentarios-cuenta]');
    if (cuenta) cuenta.textContent = comentarios.length;
    if (!comentarios.length) {
        // Sin comentarios no se pinta ningún mensaje: la lista queda vacía y el
        // bloque se cierra solo con su línea. El cajón de escribir ya dice que
        // ahí se puede comentar.
        lista.innerHTML = '';
        return;
    }
    const raices = comentarios.filter((c) => !c.comentario_padre_id).sort(porFechaDesc);
    const respuestas = comentarios.filter((c) => c.comentario_padre_id);
    let html = raices
        .map((c) => comentarioHTML(c, respuestas.filter((r) => String(r.comentario_padre_id) === String(c.id))))
        .join('');
    // Respuestas cuyo comentario padre ya no está: se muestran al final y no se
    // pierden por el camino.
    const idsRaiz = new Set(raices.map((c) => String(c.id)));
    const huerfanas = respuestas.filter((r) => !idsRaiz.has(String(r.comentario_padre_id)));
    if (huerfanas.length) html += huerfanas.map((c) => comentarioHTML(c, [])).join('');
    lista.innerHTML = html;
}

// El contador de la fila social (y el título del bloque) reflejan la lista real.
function actualizarCuentaComentarios(id) {
    const seccion = seccionComentarios(id);
    const total = seccion ? seccion.querySelectorAll('.problog-comentario').length : 0;
    document.querySelectorAll('[data-problog-comentar="' + id + '"] .problog-social-num')
        .forEach((n) => { n.textContent = String(total); });
    if (publicacionAbierta && String(publicacionAbierta.id) === String(id)) {
        publicacionAbierta.comentarios_count = total;
    }
    return total;
}

async function cargarComentariosDeLaPublicacion(id) {
    const seccion = seccionComentarios(id);
    if (!seccion) return;
    const lista = seccion.querySelector('[data-comentarios-lista]');
    if (lista) lista.innerHTML = '<p class="problogs-cargando">Cargando comentarios…</p>';
    try {
        const data = await apiRequest('/problogs/' + id + '/comentarios');
        if (!seccion.isConnected) return;   // se cerró la publicación mientras cargaba
        if (!data || data.success === false) {
            if (lista) lista.innerHTML = '<p class="problogs-vacio">No se pudieron cargar los comentarios.</p>';
            return;
        }
        pintarListaComentarios(seccion, data.comentarios || []);
        actualizarCuentaComentarios(id);
        ajustarAnchoCajasComentarios();
    } catch (err) {
        debugLog.error('Error cargando comentarios del problog:', err);
        if (lista) lista.innerHTML = '<p class="problogs-vacio">No se pudieron cargar los comentarios.</p>';
    }
}

async function enviarComentarioDeLaPublicacion(seccion) {
    const id = seccion.dataset.problogComentarios;
    const input = /** @type {HTMLTextAreaElement | null} */ (seccion.querySelector('[data-comentario-texto]'));
    const texto = (input ? input.value : '').trim();
    if (!texto) {
        showError('Escribe algo antes de comentar.');
        if (input) input.focus();
        return;
    }
    const padre = seccion.dataset.comentarioPadre || '';
    const boton = seccion.querySelector('.problog-comentario-enviar');
    if (boton) { boton.disabled = true; boton.textContent = 'Enviando…'; }
    try {
        const res = await apiRequest('/problogs/' + id + '/comentarios', {
            method: 'POST',
            body: JSON.stringify({ texto: texto, comentario_padre_id: padre ? parseInt(padre, 10) : null })
        });
        if (!res || res.success === false) {
            showError((res && res.error) || 'No se pudo publicar el comentario.');
            return;
        }
        if (input) input.value = '';
        dejarDeResponder(seccion);
        await cargarComentariosDeLaPublicacion(id);
        showSuccess('Comentario publicado.');
    } catch (err) {
        debugLog.error('Error publicando comentario:', err);
        showError('Error de conexión al comentar.');
    } finally {
        if (boton) { boton.disabled = false; boton.textContent = 'Comentar'; }
    }
}

// Envía la RESPUESTA escrita en la barra de arriba. El comentario padre sale de la
// propia barra (el campo oculto), y el texto de su input.
async function enviarRespuestaDeLaBarra() {
    const barra = barraResponder();
    if (!barra) return;
    const seccion = /** @type {HTMLElement | null} */ (document.querySelector('[data-problog-comentarios]'));
    if (!seccion) return;
    const texto = /** @type {HTMLTextAreaElement | null} */ (document.getElementById('problog-responder-texto'));
    const valor = (texto ? texto.value : '').trim();
    if (!valor) {
        showError('Escribe algo antes de responder.');
        if (texto) texto.focus();
        return;
    }
    const campoPadre = /** @type {HTMLInputElement | null} */ (document.getElementById('problog-responder-comentario-id'));
    // Se deja el padre en la sección para reutilizar el envío de siempre (que ya
    // sabe avisar de errores, recargar la lista y limpiar).
    if (campoPadre && campoPadre.value) seccion.dataset.comentarioPadre = campoPadre.value;
    const cajon = /** @type {HTMLTextAreaElement | null} */ (seccion.querySelector('[data-comentario-texto]'));
    if (cajon) cajon.value = valor;
    const enviar = /** @type {HTMLButtonElement | null} */ (barra.querySelector('.problog-responder-icono[type="submit"]'));
    if (enviar) enviar.disabled = true;
    try {
        await enviarComentarioDeLaPublicacion(seccion);
    } finally {
        if (enviar) enviar.disabled = false;
    }
}

async function alternarLikeComentario(problogId, comentarioId, boton) {
    try {
        const res = await apiRequest('/problogs/' + problogId + '/comentarios/' + comentarioId + '/like', { method: 'POST' });
        if (!res || res.success === false) {
            showError((res && res.error) || 'No se pudo dar me gusta.');
            return;
        }
        boton.classList.toggle('liked', !!res.liked);
        boton.setAttribute('aria-pressed', res.liked ? 'true' : 'false');
        const num = boton.querySelector('[data-comentario-likes]');
        if (num) num.textContent = res.likes_count;
        const svg = boton.querySelector('svg');
        if (svg) svg.setAttribute('fill', res.liked ? 'currentColor' : 'none');
    } catch (err) {
        debugLog.error('Error dando like a un comentario:', err);
        showError('Error de conexión.');
    }
}

// Botón de comentarios: lleva a los comentarios de la publicación (y si se pulsó
// desde la tarjeta del feed, antes abre la publicación).
async function irAComentarios(id) {
    // Si se pulsó desde otra sección (el perfil, por ejemplo), los comentarios
    // viven dentro de la publicación, que está en la sección Problogs: hay que
    // ir allí primero o el usuario no vería nada.
    if (seccionEl && seccionEl.classList.contains('hidden')) {
        toggleProblogs();
        await new Promise((r) => setTimeout(r, 900));   // deja terminar la transición
    }
    let seccion = seccionComentarios(id);
    if (!seccion) {
        await abrirLectura(id);
        seccion = seccionComentarios(id);
    }
    if (!seccion) return;
    desplazarA(seccion, { block: 'start' });
    const input = /** @type {HTMLTextAreaElement | null} */ (seccion.querySelector('[data-comentario-texto]'));
    if (input) setTimeout(() => input.focus({ preventScroll: true }), 450);
}

function pintarLectura(p, conAcciones) {
    const propias = !!conAcciones;
    const imagenes = p.imagenes || [];
    const autor = p.nombre_artista || 'Artista';
    const bloquesHTML = pintarCuerpo(p.bloques || [], imagenes);

    // En la vista de lectura también se puede editar/eliminar si es propia.
    // Iconos de editar/eliminar, junto al tiempo en la fila de autoría.
    const acciones = propias ? accionesIconosHTML(p) : '';

    // Los comentarios solo tienen sentido en una publicación de verdad: la vista
    // previa del editor todavía no tiene id.
    const esPublicacion = p.id && String(p.id) !== 'vista-previa';

    // Orden pedido: el texto primero, y AL FINAL de la publicación la fila de
    // likes/comentarios/reblogs con el bloque de comentarios justo debajo.
    return `
        <header class="problog-lectura-cab">
            <!-- Autoría arriba y a la izquierda: avatar, nombre y tiempo. -->
            <div class="problog-lectura-autoria">
                ${avatarHTML(p, 'problog-lectura-avatar')}
                <span class="problog-lectura-autor">${renderText(autor)}</span>
                <span class="problog-lectura-fecha">${escapeHtml(tiempoTranscurrido(p.created_at))}</span>
                ${acciones}
            </div>
            <h2 class="problog-lectura-titulo">${renderText(p.titulo)}</h2>
        </header>
        <div class="problog-lectura-cuerpo">${bloquesHTML}</div>
        ${socialHTML(p)}
        ${esPublicacion ? bloqueComentariosHTML(p) : ''}`;
}

async function abrirLectura(id) {
    if (!detalleEl || !feedEl) return;
    const detalle = detalleEl, feed = feedEl;
    // PASO 1, inmediato y sin transición: se enseña el "Cargando" y se quita el feed.
    // (Antes esto iba DENTRO de la transición, y como el navegador llama al cambio de
    // forma asíncrona, si la respuesta llegaba antes el cambio borraba lo ya pintado:
    // la publicación se quedaba sin comentarios. Lo cazó el verificador.)
    detalle.innerHTML = '<p class="problogs-cargando">Cargando…</p>';
    detalle.classList.remove('hidden');
    feed.classList.add('hidden');
    // El icono de volver vive en el header (junto a la campana) y solo se ve
    // mientras hay una publicación abierta.
    mostrarIconoVolver(true);
    try {
        const data = await apiRequest('/problogs/' + id);
        const problog = data && data.problog ? data.problog : data;
        if (!problog || (data && data.success === false) || !problog.id) {
            detalle.innerHTML = '<p class="problogs-vacio">No se pudo abrir la publicación.</p>';
            mostrarIconoVolver(false);
            return;
        }
        publicacionAbierta = problog;
        // PASO 2, con transición: ENTRA la publicación. Se ESPERA a que el cambio esté
        // aplicado antes de pintar los comentarios, o el propio cambio los borraría.
        // `vt-problogs` es la clase que hace que el barrido lateral del `root` sea SOLO de este
        // paso: sin ella, el cambio de sección heredaba esa animación (va en problogs.css).
        document.documentElement.classList.add('vt-problogs');
        await conTransicion(() => { detalle.innerHTML = pintarLectura(problog); },
            () => document.documentElement.classList.remove('vt-problogs'));
        // Los comentarios de la publicación se cargan al abrirla.
        cargarComentariosDeLaPublicacion(problog.id);
        // Y se miden las cajas con línea (el cajón de escribir) al ancho real.
        ajustarAnchoCajasComentarios();
    } catch (err) {
        debugLog.error('Error abriendo problog:', err);
        detalle.innerHTML = '<p class="problogs-vacio">No se pudo abrir la publicación.</p>';
        mostrarIconoVolver(false);
    }
}

// Icono de volver del header: aparece solo mientras hay una publicación abierta.
// Se aplica el mismo patrón que los demás iconos del header (clase `.ocultando` y
// retardo, para que la aparición y el ocultado no choquen con la campana).
function mostrarIconoVolver(mostrar) {
    const btn = document.getElementById('btn-problog-volver');
    if (!btn) return;
    clearTimeout(btn._mostrarTimer);
    clearTimeout(btn._ocultarTimer);
    if (mostrar) {
        btn.classList.remove('ocultando', 'hidden');
        return;
    }
    if (btn.classList.contains('hidden')) return;
    btn.classList.add('ocultando');
    btn._ocultarTimer = setTimeout(() => {
        btn.classList.remove('ocultando');
        btn.classList.add('hidden');
    }, 280);
}

function cerrarLectura() {
    if (!detalleEl || !feedEl) return;
    const detalle = detalleEl, feed = feedEl;
    // La vuelta al feed también va con la transición (mismo efecto, al revés).
    document.documentElement.classList.add('vt-problogs');
    conTransicion(() => {
        detalle.classList.add('hidden');
        detalle.innerHTML = '';
        feed.classList.remove('hidden');
        // Si se estaba respondiendo a un comentario, la barra se va con la vista.
        dejarDeResponder();
        mostrarIconoVolver(false);
    }, () => document.documentElement.classList.remove('vt-problogs'));
    publicacionAbierta = null;
}

// ============================================================
// VISTA PREVIA DEL EDITOR
// ============================================================
// Reúne lo que hay ahora mismo en el editor y lo pinta con el MISMO marcado de
// la vista de lectura: así se ve exactamente lo que se va a publicar, sin tener
// que guardar antes. Las imágenes se resuelven con su vista previa local
// mientras siguen sin subirse.
function abrirVistaPrevia() {
    // Mismo camino que al guardar: el texto se parte en bloques y cada etiqueta
    // <image>…</image> se convierte en la imagen de verdad (la local, mientras
    // sigue sin subirse).
    const { bloques: publicables, urls } = construirDesdeTexto();

    const titulo = (tituloEl && tituloEl.value || '').trim();
    const publicacion = {
        id: 'vista-previa',
        titulo: titulo || 'Sin título',
        bloques: publicables,
        imagenes: urls,
        nombre_artista: (artistaActual && artistaActual.nombre_artista) || 'Artista',
        foto_artista: (artistaActual && (artistaActual.foto_artista || artistaActual.foto_perfil)) || null,
        created_at: new Date().toISOString(),
        likes_count: 0,
        comentarios_count: 0,
        reblogs_count: 0,
        liked: false,
        reblogged: false
    };

    cerrarVistaPrevia();
    bloquearFondo('vista-previa');

    const capa = document.createElement('div');
    capa.id = 'problog-vista-previa-capa';

    // La vista previa se queda ENTRE el header y el nav: no los tapa.
    const cabecera = document.getElementById('main-header');
    const nav = document.getElementById('toggle-panel');
    if (cabecera) capa.style.top = Math.round(cabecera.getBoundingClientRect().bottom) + 'px';
    if (nav) capa.style.bottom = Math.round(window.innerHeight - nav.getBoundingClientRect().top) + 'px';

    capa.innerHTML = `
        <div class="problog-vista-previa-barra">
            <span class="problog-vista-previa-etiqueta">Vista previa</span>
            <button type="button" class="problog-vista-previa-cerrar" data-cerrar-vista-previa aria-label="Cerrar vista previa">✕</button>
        </div>
        <div class="problog-vista-previa-cuerpo">${pintarLectura(publicacion, false)}</div>`;

    capa.addEventListener('click', (e) => {
        if (e.target instanceof Element && e.target.closest('[data-cerrar-vista-previa]')) {
            cerrarVistaPrevia();
        }
    });

    document.body.appendChild(capa);
}

function cerrarVistaPrevia() {
    const capa = document.getElementById('problog-vista-previa-capa');
    if (capa) capa.remove();
    // El bloqueo se libera SIEMPRE, aunque la capa ya no esté: si se retiró por
    // otra vía, dejar el motivo 'vista-previa' registrado congelaría el fondo
    // para siempre (liberarFondo de un motivo ausente no hace nada).
    liberarFondo('vista-previa');
}

// Al cambiar de sección (nav, flecha del header, `+`, Chat…) la vista previa
// debe irse con la sección: si no, queda encima de la nueva sin poder cerrarla.
registrarOverlay('vista-previa-problogs', cerrarVistaPrevia);

// ============================================================
// VISTA PREVIA EN EL PERFIL
// ============================================================
// Se recuerda el último contenedor pintado en el perfil para poder refrescarlo
// tras borrar una publicación desde ahí (si no, seguiría viéndose la tarjeta).
/** @type {HTMLElement | null} */ let contenedorPerfil = null;
/** @type {string | number | null} */ let autorPerfil = null;

// Pinta la vista previa de las publicaciones dentro de la pestaña Problogs del
// perfil. Sin `autorId` es tu propio perfil (incluye borradores); con id es el
// perfil de otro artista (solo lo que ya está publicado y verificado).
// Lista del perfil: mis publicaciones o las que he reblogueado. `esBlog` = la
// pestaña «Blog» (publicaciones reblogueadas de cualquier autor).
async function cargarListaPerfil(destino, esBlog) {
    if (!destino) return;
    destino.innerHTML = '<p class="problogs-cargando">Cargando publicaciones…</p>';
    try {
        const data = await apiRequest(esBlog
            ? '/api/artistas/mis-reblogs?limit=50'
            : '/api/artistas/mis-problogs?limit=50');
        // Si el contenedor ya no está en pantalla (se cambió de pestaña mientras
        // cargaba), no se pisa nada.
        if (!destino.isConnected) return;
        // apiRequest no lanza: devuelve {success:false} si algo falla, y eso no
        // es lo mismo que "no hay publicaciones".
        if (!data || data.success === false) {
            destino.innerHTML = '<p class="problogs-vacio">No se pudieron cargar las publicaciones.</p>';
            return;
        }
        const lista = data.problogs || [];
        if (!lista.length) {
            destino.innerHTML = '<p class="problogs-vacio">' + (esBlog
                ? 'Todavía no has reblogueado ninguna publicación.'
                : 'Todavía no has publicado ningún problog.') + '</p>';
            return;
        }
        // En el blog los reblogueos NO son míos, así que van sin acciones.
        destino.innerHTML = '<div class="problogs-feed problogs-feed-perfil">' +
            lista.map((p) => tarjetaProblog(p, !esBlog)).join('') + '</div>';
    } catch (err) {
        debugLog.error('Error cargando problogs del perfil:', err);
        destino.innerHTML = '<p class="problogs-vacio">No se pudieron cargar las publicaciones.</p>';
    }
}

export async function pintarProblogsEn(contenedor, autorId) {
    if (!contenedor) return;
    contenedorPerfil = contenedor;
    autorPerfil = autorId || null;

    // Un solo listener por contenedor: la pestaña se puede reabrir muchas veces.
    if (!contenedor.dataset.problogsPerfilListo) {
        contenedor.dataset.problogsPerfilListo = '1';
        contenedor.addEventListener('click', (e) => manejarAcciones(e, true));
    }

    // En MI perfil hay dos pestañas: mis publicaciones y lo que he reblogueado.
    if (!autorPerfil) {
        contenedor.innerHTML = `
            <div class="problogs-subtabs">
                <button type="button" class="problogs-subtab activo" data-perfil-problogs="publicaciones">Publicaciones</button>
                <button type="button" class="problogs-subtab" data-perfil-problogs="blog">Blog</button>
            </div>
            <div class="problogs-perfil-lista" data-perfil-lista></div>`;
        const destino = contenedor.querySelector('[data-perfil-lista]');
        contenedor.querySelectorAll('[data-perfil-problogs]').forEach((b) => {
            b.addEventListener('click', () => {
                contenedor.querySelectorAll('[data-perfil-problogs]')
                    .forEach((x) => x.classList.toggle('activo', x === b));
                cargarListaPerfil(destino, b.dataset.perfilProblogs === 'blog');
            });
        });
        await cargarListaPerfil(destino, false);
        return;
    }

    // Perfil de OTRO artista: solo sus publicaciones.
    contenedor.innerHTML = '<p class="problogs-cargando">Cargando publicaciones…</p>';
    try {
        const data = await apiRequest('/problogs?artista=' + encodeURIComponent(autorPerfil) + '&limit=50');
        // Si el contenedor ya no es el que se está viendo (se cambió de pestaña
        // mientras cargaba), no se pisa el contenido nuevo.
        if (contenedor !== contenedorPerfil || !contenedor.isConnected) return;
        // apiRequest no lanza: devuelve {success:false} si algo falla, y eso no
        // es lo mismo que "no hay publicaciones".
        if (!data || data.success === false) {
            contenedor.innerHTML = '<p class="problogs-vacio">No se pudieron cargar las publicaciones.</p>';
            return;
        }
        const lista = data.problogs || [];
        if (!lista.length) {
            contenedor.innerHTML = '<p class="problogs-vacio">Este artista todavía no ha publicado ningún problog.</p>';
            return;
        }
        contenedor.innerHTML = '<div class="problogs-feed problogs-feed-perfil">' +
            lista.map((p) => tarjetaProblog(p, false)).join('') + '</div>';
    } catch (err) {
        debugLog.error('Error cargando problogs del perfil:', err);
        contenedor.innerHTML = '<p class="problogs-vacio">No se pudieron cargar las publicaciones.</p>';
    }
}

// Se vuelve a pedir la lista si la vista previa del perfil está a la vista.
function refrescarVistaPreviaPerfil() {
    if (contenedorPerfil && contenedorPerfil.isConnected) {
        const tab = document.querySelector('.perfil-tab-btn[data-tab="problogs"]');
        if (tab && tab.classList.contains('active')) pintarProblogsEn(contenedorPerfil, autorPerfil);
    }
}

// Acciones de las tarjetas y de la vista de lectura (delegadas en un solo sitio).
// `desdePerfil` = el clic viene de la vista previa del perfil, donde la lectura
// vive en otra sección: hay que dejarla visible antes de abrirla o no se vería.
function manejarAcciones(e, desdePerfil) {
    const like = e.target.closest('[data-problog-like]');
    if (like) {
        e.stopPropagation();
        alternarLike(parseInt(like.dataset.problogLike, 10));
        return;
    }
    const reblog = e.target.closest('[data-problog-reblog]');
    if (reblog) {
        e.stopPropagation();
        alternarReblog(parseInt(reblog.dataset.problogReblog, 10));
        return;
    }
    const comentar = e.target.closest('[data-problog-comentar]');
    if (comentar) {
        e.stopPropagation();
        // Los comentarios de Problogs van dentro de la publicación: el botón
        // lleva hasta ellos (si se pulsó en la tarjeta, abre la publicación).
        irAComentarios(parseInt(comentar.dataset.problogComentar, 10));
        return;
    }
    const likeComentario = e.target.closest('[data-comentario-like]');
    if (likeComentario) {
        e.stopPropagation();
        const seccion = likeComentario.closest('[data-problog-comentarios]');
        if (seccion) {
            alternarLikeComentario(seccion.dataset.problogComentarios,
                parseInt(likeComentario.dataset.comentarioLike, 10), likeComentario);
        }
        return;
    }
    const responder = e.target.closest('[data-comentario-responder]');
    if (responder) {
        e.stopPropagation();
        const seccion = responder.closest('[data-problog-comentarios]');
        if (seccion) {
            responderA(seccion, parseInt(responder.dataset.comentarioResponder, 10),
                responder.dataset.comentarioAutor || '');
        }
        return;
    }
    const editar = e.target.closest('[data-problog-editar]');
    if (editar) {
        e.stopPropagation();
        const id = parseInt(editar.dataset.problogEditar, 10);
        if (publicacionAbierta && publicacionAbierta.id === id) {
            cargarParaEditar(publicacionAbierta);
        } else {
            // La tarjeta del feed no trae los bloques completos: se piden.
            apiRequest('/problogs/' + id).then((data) => {
                const problog = data && data.problog ? data.problog : data;
                if (problog && problog.id) cargarParaEditar(problog);
                else showError('No se pudo abrir la publicación para editarla.');
            }).catch((err) => {
                // `apiRequest` LANZA si no hay respuesta (2026-10-18): sin este catch, editar una
                // publicacion con la red caida no hacia nada y dejaba un unhandled rejection.
                debugLog.error('Error al abrir la publicación para editar:', err);
                showError('No se pudo abrir la publicación para editarla.');
            });
        }
        return;
    }
    const eliminar = e.target.closest('[data-problog-eliminar]');
    if (eliminar) {
        e.stopPropagation();
        const id = parseInt(eliminar.dataset.problogEliminar, 10);
        const card = eliminar.closest('.problog-card');
        const nodoTitulo = card ? card.querySelector('.problog-card-titulo') : null;
        const titulo = (publicacionAbierta && publicacionAbierta.id === id)
            ? publicacionAbierta.titulo
            : (nodoTitulo ? nodoTitulo.textContent : '');
        eliminarProblog(id, titulo);
        return;
    }
    // Clic en la tarjeta (y no en una acción) -> vista de lectura.
    const card = e.target.closest('.problog-card');
    if (!card) return;
    if (desdePerfil) abrirProblogDesdeNotificacion(card.dataset.id);
    else abrirLectura(card.dataset.id);
}

// ============================================================
// INICIALIZACIÓN
// ============================================================
// El icono de volver del header cierra la lectura. Se expone para que main.js lo
// conecte (igual que el resto de iconos del header).
export function volverDesdeLectura() {
    cerrarLectura();
}

export function setupProblogs() {
    form = document.getElementById('problog-form');

    // El icono de Problogs del nav, pulsado OTRA VEZ estando ya dentro, refresca el feed con el
    // MISMO círculo que Cavents (antes volvía a Cavents). galeria-ui no puede importarnos (sería
    // un ciclo), así que le dejamos aquí cómo recargar.
    registrarRefrescoProblogs(() => {
        feedCargado = false;
        return cargarFeed();
    });

    // La pestaña Problogs del perfil avisa por evento: perfil.js no puede
    // importarnos sin crear un ciclo de módulos. Se registra ANTES del corte de
    // abajo a propósito, porque la vista previa no depende del editor.
    document.addEventListener('perfil:problogs', (e) => {
        const d = (/** @type {CustomEvent} */ (e)).detail || {};
        pintarProblogsEn(d.contenedor, d.autorId);
    });

    if (!form) return;   // la sección no está en esta página

    tituloEl = document.getElementById('problog-titulo');
    contenidoEl = document.getElementById('problog-contenido');
    archivoEl = document.getElementById('problog-file');
    etiquetasEl = document.getElementById('problog-etiquetas');
    addImagenBtn = document.getElementById('problog-add-imagen');
    portadasEl = document.getElementById('problog-portadas');
    // Guardar y limpiar viven en la barra inferior (antes los tenía el propio
    // formulario, junto al final).
    guardarBtn = document.getElementById('problog-nav-publicar');
    limpiarBtn = document.getElementById('problog-nav-limpiar');
    vistaPreviaBtn = document.getElementById('problog-vista-previa');
    feedEl = document.getElementById('problogs-feed');
    detalleEl = document.getElementById('problogs-detalle');
    seccionEl = document.getElementById('problogs');
    masBtn = document.getElementById('problogs-mas');

    addImagenBtn?.addEventListener('click', () => anadirImagen());
    limpiarBtn?.addEventListener('click', async () => {
        // Confirmación: antes vaciaba el editor de golpe y se perdía el título,
        // el texto y las etiquetas que ya estuvieran escritos.
        if (!editorVacio()) {
            const ok = await showConfirm('¿Vaciar la publicación? Se perderá lo que tengas escrito.');
            if (!ok) return;
        }
        limpiarEditor();
    });
    vistaPreviaBtn?.addEventListener('click', abrirVistaPrevia);
    form.addEventListener('submit', guardar);

    // (Aquí estaban los botones "Todas / Mías" y cambiarFiltro(): ese marcado no
    // existe en el HTML, así que modoMias nunca podía pasar a true. El feed es
    // siempre el público y las publicaciones propias se ven en el perfil.)

    // Respaldo del scroll infinito: pulsar "Cargar más" a mano.
    masBtn?.addEventListener('click', () => {
        if (hayMasFeed && !cargandoFeed) cargarPagina(paginaFeed + 1, false);
    });
    conectarObservadorFeed();

    // El marco es un campo editable: al escribir se refrescan el contador y el
    // alto, y el archivo elegido con el icono de imagen se inserta como etiqueta.
    contenidoEl?.addEventListener('input', () => {
        actualizarContador();
        ajustarAltoContenido();
    });
    archivoEl?.addEventListener('change', alElegirImagen);

    // Los iconos de formato: un solo listener delegado para todos.
    document.getElementById('problog-anadir')?.addEventListener('click', (e) => {
        const btn = /** @type {HTMLElement | null} */ (e.target instanceof Element ? e.target.closest('[data-formato]') : null);
        if (btn) aplicarFormato(btn.dataset.formato);
    });

    // Elegir la portada: un solo listener para los cuadros.
    portadasEl?.addEventListener('click', (e) => {
        const cuadro = e.target.closest('[data-portada]');
        if (!cuadro) return;
        portadaNombre = cuadro.dataset.portada;
        pintarPortadas();
    });

    // Hueco de abajo: se recalcula al cambiar lo que tapa (ventana, teclado) y al
    // abrirse el panel, que arranca oculto y entonces las barras miden 0.
    ajustarHuecoInferior();
    window.addEventListener('resize', ajustarHuecoInferior);
    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', ajustarHuecoInferior);
        window.visualViewport.addEventListener('scroll', ajustarHuecoInferior);
    }
    // El teclado no aparece de golpe: se vuelve a mirar cuando termina de abrir.
    contenidoEl?.addEventListener('focus', () => setTimeout(ajustarHuecoInferior, 350));
    contenidoEl?.addEventListener('blur', () => setTimeout(ajustarHuecoInferior, 350));
    const panelArtista = document.getElementById('panel-artista');
    if (panelArtista && typeof MutationObserver === 'function') {
        new MutationObserver(ajustarHuecoInferior)
            .observe(panelArtista, { attributes: true, attributeFilter: ['class'] });
    }
    // El hueco se mide con el editor VISIBLE: mientras está oculto las barras
    // miden 0 y el resultado sería un salto al abrirse. Se observa la propia caja
    // del editor para recalcular en cuanto aparece (cambia su clase `hidden`).
    const editorContenedor = document.getElementById('crear-problogs-contenido');
    if (editorContenedor && typeof MutationObserver === 'function') {
        new MutationObserver(ajustarHuecoInferior)
            .observe(editorContenedor, { attributes: true, attributeFilter: ['class'] });
    }

    // El feed se abre con el icono del header. Se OBSERVA la clase de la sección
    // en vez de engancharse a ese botón: así funciona sin depender de quién la
    // muestre (galeria-ui la toca desde varios sitios).
    if (seccionEl && !observandoSeccion) {
        observandoSeccion = true;
        const aplicar = () => {
            const visible = !seccionEl.classList.contains('hidden');
            if (visible && !feedCargado) cargarFeed();
        };
        new MutationObserver(aplicar).observe(seccionEl, { attributes: true, attributeFilter: ['class'] });
        aplicar();
        // PRECARGA: el feed se pide en cuanto el navegador está libre, no al abrir la sección.
        // Así, cuando el usuario pulsa Problogs, las publicaciones ya están y no hay esqueleto.
        cuandoLibre(() => { if (!feedCargado) cargarFeed(); });
    }

    feedEl?.addEventListener('click', (e) => manejarAcciones(e, false));
    detalleEl?.addEventListener('click', (e) => manejarAcciones(e, false));
    // El formulario de comentarios vive dentro de la vista de lectura (que se
    // reescribe con innerHTML), así que se escucha delegado en el contenedor.
    detalleEl?.addEventListener('submit', (e) => {
        const form = e.target.closest('[data-problog-comentario-form]');
        if (!form) return;
        e.preventDefault();
        const seccion = form.closest('[data-problog-comentarios]');
        if (seccion) enviarComentarioDeLaPublicacion(seccion);
    });

    // Barra de responder: es HTML fijo de la página (no se reescribe con la vista
    // de lectura), así que sus eventos se escuchan directamente.
    barraResponder()?.addEventListener('submit', (e) => {
        e.preventDefault();
        enviarRespuestaDeLaBarra();
    });
    barraResponder()?.addEventListener('click', (e) => {
        if (e.target instanceof Element && e.target.closest('[data-responder-cancelar]')) dejarDeResponder();
    });
    // La barra se coloca como el cajón de comentarios de Cavents: midiendo el
    // teclado con `visualViewport` y poniendo el borde de abajo en píxeles. SÍ se
    // escucha el `scroll` del viewport visual (igual que Cavents): cuando el
    // sistema desplaza ese viewport (al enfocar el input o al bajar por la página)
    // hay que recalcular. No produce baile porque solo se toca el estilo si el
    // valor cambia de verdad, y como mucho un píxel.
    ajustarBarraResponderAlTeclado();
    window.addEventListener('resize', ajustarBarraResponderAlTeclado);
    window.addEventListener('orientationchange', ajustarBarraResponderAlTeclado);
    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', ajustarBarraResponderAlTeclado);
        window.visualViewport.addEventListener('scroll', ajustarBarraResponderAlTeclado);
    }

    // Al entrar en la pestaña Problogs, el editor arranca limpio — pero solo si
    // NO se está editando algo y el editor está VACÍO del todo: antes bastaba
    // con que el contenido estuviera vacío para borrar también el título y las
    // etiquetas ya escritos.
    document.getElementById('tab-problogs')?.addEventListener('click', () => {
        if (!editandoId && editorVacio()) limpiarEditor();
        // El editor acaba de hacerse visible: es el momento de medir su alto y el
        // hueco de abajo (con el editor oculto las barras miden 0).
        ajustarAltoContenido();
        ajustarHuecoInferior();
    });

    limpiarEditor();
}
