// @ts-check
// js/auth-logic.js - Lógica de autenticación para la página separada

import { login, register } from './auth.js?v=00ee6a34fb';
import { ARTISTA_KEY, apiRequest } from './config.js?v=29a6813d18';
import { showSuccess, showError, showWarning, showInfo, setButtonLoading, showConfirmChoice } from './notificaciones.js?v=a2dfb905a6';
import { mostrarErrores, debounce, debugLog, decodeHTMLEntities } from './utils.js?v=6fc6bda81b';
import { setupDarkModeToggle } from './theme.js?v=f024ca3802'; // v67
import {
    biometriaDisponible, biometriaRegistrada, haySesionGuardada, obtenerIdentidadUsuario,
    guardarSesionEnDispositivo, borrarSesionGuardada,
    obtenerCredencialesRecordadas, desbloquearConBiometria, limpiarOlvidoExplicito
} from './biometric-login.js?v=6cec0c6549';
import { initCustomSelect } from './custom-select.js?v=bdd3bf5b51';

// ============================================
// VARIABLES GLOBALES
// ============================================
let currentStep = 1;
const totalSteps = 5;

// Estado de disponibilidad de email y nombre de usuario
/** @type {Record<string, boolean | null>} */
const disponibilidad = {
    email: null,   // true | false | null (sin verificar)
    nombre: null
};

// mostrarErrores y debounce importados de utils.js

// Ciudades para el registro (compartido con el chat vía js/ciudades.js)
const ciudadesPorPais = window.CIUDADES_POR_PAIS || {};
const ciudadBandera = window.BANDERA_POR_CIUDAD || {};

function poblarCiudades(paisSeleccionado) {
    const hiddenInput = /** @type {HTMLInputElement} */ (document.getElementById('reg-ciudad'));
    const trigger = /** @type {HTMLElement} */ (document.getElementById('ciudad-trigger'));
    const dropdown = /** @type {HTMLElement} */ (document.getElementById('ciudad-dropdown'));
    if (!hiddenInput || !trigger || !dropdown) return;

    dropdown.innerHTML = '';
    hiddenInput.value = '';
    trigger.textContent = 'Selecciona tu ciudad';

    if (paisSeleccionado && ciudadesPorPais[paisSeleccionado]) {
        const data = ciudadesPorPais[paisSeleccionado];
        Object.keys(data).forEach(departamento => {
            const groupLabel = document.createElement('div');
            groupLabel.className = 'custom-select-group';
            groupLabel.textContent = departamento;
            dropdown.appendChild(groupLabel);

            data[departamento].forEach(ciudad => {
                const item = document.createElement('div');
                item.className = 'custom-select-option';
                const bandera = ciudadBandera[ciudad] || '';
                item.innerHTML = (bandera
                    ? `<img src="iconos/banderas/${bandera}" alt="" class="custom-select-flag" />`
                    : '') + `<span>${ciudad}</span>`;
                item.addEventListener('click', () => {
                    hiddenInput.value = ciudad;
                    trigger.textContent = ciudad;
                    // Disparar evento change para validación
                    hiddenInput.dispatchEvent(new Event('change', { bubbles: true }));
                    dropdown.classList.remove('open');
                    trigger.setAttribute('aria-expanded', 'false');
                });
                dropdown.appendChild(item);
            });
        });
    }
}

function paisChangeHandler() {
    const paisSelect = /** @type {HTMLSelectElement} */ (document.getElementById('reg-pais'));
    if (paisSelect) {
        poblarCiudades(paisSelect.value);
    }
}

// El conversor de <select> a desplegable propio vive en `custom-select.js`: el panel ya tenia
// la version ACCESIBLE (role=combobox, aria-expanded/controls/activedescendant y teclado) y el
// registro se habia quedado con una copia vieja que solo funcionaba con raton. Una sola
// implementacion para los dos. (2026-10-18)
/**
 * `getElementById` devuelve `HTMLElement | null`, pero estos son `<select>`: se anota para que el
 * tipo cuadre con el de `initCustomSelect` (que necesita `.options` y `.selectedOptions`).
 * @param {string} id
 * @returns {HTMLSelectElement | null}
 */
function selectPorId(id) {
    return /** @type {HTMLSelectElement | null} */ (document.getElementById(id));
}

function setupAllCustomSelects() {
    // Rol (paso 1). FALTABA en esta lista: `#reg-rol` se quedaba como `<select>` nativo y por eso
    // su desplegable se abria con el estilo del sistema, distinto del resto. Es el mismo caso que
    // `#reg-pais`, que ya estaba convertido. (2026-10-16)
    initCustomSelect(selectPorId('reg-rol'), '¿Cómo participarás?');
    // País
    initCustomSelect(selectPorId('reg-pais'), 'Selecciona tu país');
    // Fecha
    initCustomSelect(selectPorId('reg-dia'), 'Día');
    initCustomSelect(selectPorId('reg-mes'), 'Mes');
    initCustomSelect(selectPorId('reg-ano'), 'Año');
    // Género
    initCustomSelect(selectPorId('reg-genero'), 'Selecciona Género');
}

// Ejecutar al cargar
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupAllCustomSelects);
} else {
    setupAllCustomSelects();
}

// Dropdown toggle con posicionamiento fixed
document.addEventListener('DOMContentLoaded', () => {
    const trigger = /** @type {HTMLElement} */ (document.getElementById('ciudad-trigger'));
    const dropdown = /** @type {HTMLElement} */ (document.getElementById('ciudad-dropdown'));
    if (!trigger || !dropdown) return;

    function positionDropdown() {
        const rect = trigger.getBoundingClientRect();
        dropdown.style.top = (rect.bottom + 4) + 'px';
        dropdown.style.left = Math.max(0, Math.min(rect.left, window.innerWidth - rect.width - 24)) + 'px';
        dropdown.style.width = rect.width + 'px';
    }

    trigger.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const isOpen = dropdown.classList.contains('open');
        if (!isOpen) positionDropdown();
        dropdown.classList.toggle('open');
        // El estado tiene que ANUNCIARSE: sin esto un lector de pantalla dice siempre «contraido».
        trigger.setAttribute('aria-expanded', String(!isOpen));
    });

    window.addEventListener('scroll', () => {
        if (dropdown.classList.contains('open')) positionDropdown();
    }, { passive: true });

    window.addEventListener('resize', () => {
        if (dropdown.classList.contains('open')) positionDropdown();
    }, { passive: true });

    document.addEventListener('click', (e) => {
        if (!(e.target instanceof Element) || !e.target.closest('.custom-select')) {
            dropdown.classList.remove('open');
            trigger.setAttribute('aria-expanded', 'false');
        }
    });
});

async function verificarDisponibilidad(tipo, valor, inputElement) {
    const clave = tipo === 'email' ? 'email' : 'nombre';

    if (!valor.trim()) {
        inputElement.classList.remove('input-available', 'input-unavailable');
        const msg = inputElement.parentElement.querySelector('.validation-message');
        if (msg) msg.remove();
        disponibilidad[clave] = null;
        return;
    }

    try {
        const endpoint = tipo === 'email'
            ? `/api/artistas/verificar-email/${encodeURIComponent(valor)}`
            : `/api/artistas/verificar-nombre/${encodeURIComponent(valor)}`;

        const data = await apiRequest(endpoint);

        let msg = inputElement.parentElement.querySelector('.validation-message');
        if (!msg) {
            msg = document.createElement('div');
            msg.className = 'validation-message';
            inputElement.parentElement.appendChild(msg);
        }

        if (data.available) {
            inputElement.classList.remove('input-unavailable');
            inputElement.classList.add('input-available');
            msg.classList.remove('unavailable');
            msg.style.display = 'none';
            disponibilidad[clave] = true;
        } else {
            inputElement.classList.remove('input-available');
            inputElement.classList.add('input-unavailable');
            msg.className = 'validation-message unavailable';
            msg.style.display = 'block';
            const mensajeError = tipo === 'email'
                ? '❌ Este correo ya está registrado'
                : '❌ Este nombre de usuario ya está en uso';
            msg.textContent = mensajeError;
            disponibilidad[clave] = false;
        }
    } catch (error) {
        // Fallo de RED (apiRequest ahora LANZA cuando no hay respuesta). NO se puede afirmar que el
        // correo este ocupado: antes esto caia en la rama de `data.available === undefined`, pintaba
        // «ya esta registrado» y bloqueaba el registro con un mensaje falso. Se deja el campo neutro
        // y se limpia el aviso; el paso pedira «espera mientras verificamos». (2026-10-18)
        debugLog.error('Error al verificar disponibilidad:', error);
        disponibilidad[clave] = null;
        inputElement.classList.remove('input-available', 'input-unavailable');
        const aviso = inputElement.parentElement.querySelector('.validation-message');
        if (aviso) aviso.style.display = 'none';
    }
}

// ============================================
// VALIDACIONES DE FORMATO
// ============================================

// Dominios de correo desechable / temporal conocidos (deduplicados)
const DOMINIOS_DESECHABLES = [...new Set([
    'mailinator.com', 'tempmail.com', 'guerrillamail.com', 'throwam.com',
    'sharklasers.com', 'guerrillamailblock.com', 'grr.la', 'guerrillamail.info',
    'guerrillamail.biz', 'guerrillamail.de', 'guerrillamail.net', 'guerrillamail.org',
    'spam4.me', 'trashmail.com', 'trashmail.me', 'trashmail.net', 'trashmail.at',
    'trashmail.io', 'trashmail.xyz', 'yopmail.com', 'yopmail.fr', 'cool.fr.nf',
    'jetable.fr.nf', 'nospam.ze.tc', 'nomail.xl.cx', 'mega.zik.dj', 'speed.1s.fr',
    'courriel.fr.nf', 'moncourrier.fr.nf', 'monemail.fr.nf', 'monmail.fr.nf',
    'dispostable.com', 'mailnull.com', 'maildrop.cc', 'discard.email',
    'spamgourmet.com', 'spamgourmet.net', 'spamgourmet.org',
    'fakeinbox.com', 'tempr.email',
    'spamthisplease.com', 'binkmail.com', 'bobmail.info', 'chammy.info',
    'devnullmail.com', 'ditchymail.com', 'dontmailme.org', 'dump-email.info',
    'fudgerub.com', 'iheartspam.org', 'jetable.com', 'jetable.net', 'jetable.org',
    'klzlk.com', 'lol.ovpn.to', 'lookugly.com', 'lortemail.dk', 'mail.mezimages.net',
    'mailscrap.com', 'meltmail.com', 'migmail.net', 'migumail.com', 'mintemail.com',
    'mt2009.com', 'mx0.wwwnew.eu', 'mytrashmail.com', 'noclickemail.com',
    'nogmailspam.info', 'nospamfor.us', 'nowmymail.com', 'objectmail.com',
    'obobbo.com', 'onewaymail.com', 'pookmail.com', 'proxymail.eu', 'rcpt.at',
    'rfc822.org', 's0ny.net', 'safe-mail.net', 'shortmail.net', 'skeefmail.com',
    'slopsbox.com', 'smellfear.com', 'snkmail.com', 'sofimail.com', 'sogetthis.com',
    'soodonims.com', 'spam.la', 'spamavert.com', 'spambox.us', 'spamcannon.com',
    'spamcannon.net', 'spamcon.org', 'spamevader.net', 'spamfree24.org',
    'spamgob.com', 'spamherelots.com', 'spamhereplease.com', 'spamhole.com',
    'spamify.com', 'spaminator.de', 'spamkill.info', 'spaml.de', 'spammotel.com',
    'spamobox.com', 'spamoff.de', 'spamslicer.com', 'spamspot.com',
    'spamtrail.com', 'spamtrap.ro',
    'supergreatmail.com', 'supermailer.jp', 'suremail.info', 'tempe-mail.com',
    'tempinbox.co.uk', 'tempinbox.com', 'temporary-mail.net', 'temporaryemail.net',
    'temporaryemail.us', 'temporaryforwarding.com', 'temporaryinbox.com',
    'temporarymailaddress.com', 'thanksnospam.info', 'thisisnotmyrealemail.com',
    'throwaway.email', 'tilien.com', 'tittbit.in', 'tmailinator.com',
    'tosunkaya.com', 'tradermail.info', 'trash-mail.com', 'trash-mail.de',
    'trash-mail.ga', 'trash-mail.io', 'trash-mail.me', 'trash-mail.net',
    'trashdevil.com', 'trashdevil.de', 'trashemail.de', 'trashimail.com',
    'trashinbox.com', 'trashmail.de',
    'trashmail.org', 'trashmailer.com', 'trashtimail.com', 'trashtymail.com',
    'trbvm.com', 'turual.com', 'twinmail.de', 'tyldd.com', 'uggsrock.com',
    'uroid.com', 'us.af', 'venompen.com', 'veryrealemail.com', 'viditag.com',
    'viewcastmedia.com', 'viewcastmedia.net', 'viewcastmedia.org', 'webemail.me',
    'webm4il.info', 'wegwerfmail.de', 'wegwerfmail.net', 'wegwerfmail.org',
    'wilemail.com', 'willselfdestruct.com', 'wuzupmail.net', 'xagloo.com',
    'xemaps.com', 'xents.com', 'xmaily.com', 'xoxy.net', 'xyzfree.net',
    'yep.it', 'yogamaven.com', 'yourdomain.com', 'ypmail.webarnak.fr.eu.org',
    'yuurok.com', 'z1p.biz', 'za.com', 'zehnminuten.de', 'zehnminutenmail.de',
    'zippymail.info', 'zoemail.net', 'zomg.info', 'temp-mail.org', 'temp-mail.io',
    'tempmail.net', 'tempmail.org', 'tempmail.de', 'tempmail.co', 'tempemail.net',
    'mohmal.com', 'mailnesia.com', 'crazymailing.com'
])];

// TLDs válidos más comunes (lista amplia pero razonable)
const TLDS_VALIDOS = [
    'com', 'net', 'org', 'edu', 'gov', 'mil', 'int',
    'co', 've', 'mx', 'ar', 'cl', 'pe', 'ec', 'bo', 'py', 'uy', 'cr', 'gt',
    'hn', 'sv', 'ni', 'pa', 'do', 'cu', 'pr', 'ht', 'jm', 'tt', 'bb', 'lc', 'vc',
    'gd', 'ag', 'dm', 'kn', 'us', 'ca', 'es', 'fr', 'de', 'it', 'pt', 'uk', 'io',
    'info', 'biz', 'app', 'dev', 'online', 'site', 'web', 'store', 'shop', 'tech',
    'media', 'news', 'blog', 'art', 'music', 'live', 'pro', 'plus', 'studio',
    'digital', 'solutions', 'services', 'global', 'world', 'network', 'group',
    'com.ve', 'net.ve', 'org.ve', 'co.ve', 'com.mx', 'com.ar', 'com.co',
    'com.pe', 'com.ec', 'com.bo', 'com.py', 'com.uy', 'com.gt', 'com.hn',
    'com.sv', 'com.ni', 'com.pa', 'com.do', 'com.cu', 'com.pr', 'co.uk',
    'org.uk', 'me.uk', 'ac.uk', 'gov.uk', 'edu.mx', 'gob.ve', 'gob.mx'
];

function esEmailValido(email) {
    const trimmed = email.trim().toLowerCase();
    // Formato básico
    const re = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    if (!re.test(trimmed)) return false;
    // Verificar que el dominio tenga formato correcto
    const dominio = trimmed.split('@')[1];
    if (!dominio || dominio.length < 4) return false;
    // Verificar TLD
    const partes = dominio.split('.');
    if (partes.length < 2) return false;
    const tld = partes[partes.length - 1];
    if (tld.length < 2 || tld.length > 10) return false;
    return true;
}

function esDominioDesechable(email) {
    const dominio = email.trim().toLowerCase().split('@')[1] || '';
    return DOMINIOS_DESECHABLES.includes(dominio);
}

function esTLDSospechoso(email) {
    const dominio = email.trim().toLowerCase().split('@')[1] || '';
    const partes = dominio.split('.');
    const tld = partes[partes.length - 1];
    const dominioCompleto = partes.slice(-2).join('.');
    return !TLDS_VALIDOS.includes(tld) && !TLDS_VALIDOS.includes(dominioCompleto);
}

// Normaliza un teléfono venezolano: quita espacios, guiones, paréntesis y
// puntos; convierte 58XXXXXXXXXX en +58XXXXXXXXXX. Devuelve 0414XXXXXXX,
// +58414XXXXXXX o el texto limpio si no encaja.
function normalizarTelefonoVE(telefono) {
    let s = String(telefono || '').trim().replace(/[\s\-().]/g, '');
    if (/^58\d{10}$/.test(s)) s = '+' + s;
    return s;
}

function esTelefonoValido(telefono) {
    // Formato venezolano: 0414XXXXXXX (11 dígitos) o +58414XXXXXXX
    return /^(?:\+58|0)4\d{9}$/.test(normalizarTelefonoVE(telefono));
}

// Nivel mínimo aceptado para registrarse (3 = "Buena")
const NIVEL_MIN_PASSWORD = 3;

// Evalúa los requisitos de una contraseña
function evaluarRequisitosPassword(password) {
    return {
        length: password.length >= 8,
        lower: /[a-z]/.test(password),
        upper: /[A-Z]/.test(password),
        number: /\d/.test(password),
        special: /[^A-Za-z0-9]/.test(password)
    };
}

// Calcula el nivel de fortaleza (0 a 4) y su etiqueta
function calcularFortalezaPassword(password) {
    // El backend SANA con `.trim()` ANTES de medir (`body('password').trim()` en authRoutes), asi
    // que aqui se mide LO MISMO. Con el valor crudo, un espacio al final contaba como «simbolo»:
    // el medidor decia «Buena» y el servidor respondia 400 «contraseña muy debil». (2026-10-18)
    const valor = String(password || '').trim();
    if (!valor) {
        return { nivel: 0, etiqueta: '', requisitos: evaluarRequisitosPassword('') };
    }

    const req = evaluarRequisitosPassword(valor);

    // Los CINCO requisitos son obligatorios para aprobar (minimo nivel 3): asi la lista que ve el
    // usuario es EXACTAMENTE lo que se exige. Faltando uno, el nivel se queda en «Media», que el
    // backend rechaza. «Fuerte» = los cinco con 12+ caracteres. (2026-10-18)
    let nivel;
    if (!req.length) nivel = 1;                                                 // Débil
    else if (!(req.lower && req.upper && req.number && req.special)) nivel = 2;  // Media
    else nivel = valor.length >= 12 ? 4 : 3;                                    // Buena / Fuerte

    const etiquetas = { 1: 'Débil', 2: 'Media', 3: 'Buena', 4: 'Fuerte' };
    return { nivel, etiqueta: etiquetas[nivel], requisitos: req };
}

// Actualiza la UI del medidor en tiempo real
function actualizarMedidorPassword(password) {
    const strengthEl = /** @type {HTMLInputElement} */ (document.getElementById('password-strength'));
    const requirementsEl = /** @type {HTMLInputElement} */ (document.getElementById('password-requirements'));
    if (!strengthEl || !requirementsEl) return;

    const labelEl = strengthEl.querySelector('.strength-label');
    const { nivel, etiqueta, requisitos } = calcularFortalezaPassword(password);

    if (!password) {
        strengthEl.classList.remove('active');
        requirementsEl.classList.remove('active');
        strengthEl.removeAttribute('data-level');
        if (labelEl) labelEl.textContent = '';
    } else {
        strengthEl.classList.add('active');
        requirementsEl.classList.add('active');
        strengthEl.setAttribute('data-level', nivel);
        if (labelEl) labelEl.textContent = etiqueta;
    }

    // Marcar requisitos cumplidos
    requirementsEl.querySelectorAll('li').forEach(li => {
        const clave = li.dataset.req;
        li.classList.toggle('met', !!requisitos[clave]);
    });
}

// Marca un input con borde rojo y devuelve false
function marcarInputError(input) {
    if (input) input.classList.add('input-error');
    return false;
}

const verificarEmailDebounced = debounce((valor, input) => {
    verificarDisponibilidad('email', valor, input);
}, 800);

const verificarNombreDebounced = debounce((valor, input) => {
    verificarDisponibilidad('nombre', valor, input);
}, 800);

// ============================================
// SELECTORES DE FECHA PARA REGISTRO
// ============================================
function cargarSelectoresFecha() {
    // Guardar valores actuales antes de reconstruir (para no perderlos al volver atrás)
    const diaSelect = /** @type {HTMLSelectElement} */ (document.getElementById('reg-dia'));
    const mesSelect = /** @type {HTMLSelectElement} */ (document.getElementById('reg-mes'));
    const anoSelect = /** @type {HTMLSelectElement} */ (document.getElementById('reg-ano'));
    const diaActual = diaSelect ? diaSelect.value : '';
    const mesActual = mesSelect ? mesSelect.value : '';
    const anoActual = anoSelect ? anoSelect.value : '';

    if (diaSelect) {
        diaSelect.innerHTML = '<option value="" disabled selected>Día</option>';
        for (let i = 1; i <= 31; i++) {
            const option = document.createElement('option');
            option.value = String(i);
            option.textContent = String(i);
            diaSelect.appendChild(option);
        }
        if (diaActual) diaSelect.value = diaActual;
    }
    if (mesSelect) {
        mesSelect.innerHTML = '<option value="" disabled selected>Mes</option>';
        const meses = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
        meses.forEach((nombre, i) => {
            const option = document.createElement('option');
            option.value = String(i + 1);
            option.textContent = nombre;
            mesSelect.appendChild(option);
        });
        if (mesActual) mesSelect.value = mesActual;
    }
    if (anoSelect) {
        anoSelect.innerHTML = '<option value="" disabled selected>Año</option>';
        const maxYear = new Date().getFullYear() - 18;
        for (let i = maxYear; i >= 1900; i--) {
            const option = document.createElement('option');
            option.value = String(i);
            option.textContent = String(i);
            anoSelect.appendChild(option);
        }
        if (anoActual) anoSelect.value = anoActual;
    }
}

// ============================================
// MANEJO DE PASOS DEL REGISTRO
// ============================================

function showStep(step) {
    document.querySelectorAll('.step').forEach(el => { /** @type {HTMLElement} */ (el).style.display = 'none'; });
    const target = /** @type {HTMLElement | null} */ (document.querySelector(`.step[data-step="${step}"]`));
    if (target) target.style.display = 'block';
    currentStep = step;

    // Limpiar solo estilos de error al cambiar de paso (preservar mensajes de disponibilidad)
    document.querySelectorAll('.input-error').forEach(el => el.classList.remove('input-error'));
    document.querySelectorAll('.error-message-field.visible').forEach(el => el.classList.remove('visible'));
    // Solo limpiar clases de disponibilidad visual, no los mensajes
    document.querySelectorAll('.input-available, .input-unavailable').forEach(el => {
        el.classList.remove('input-available', 'input-unavailable');
    });

    // Cargar ciudades al llegar al paso 2
    if (step === 2) {
        const paisSelect = /** @type {HTMLSelectElement} */ (document.getElementById('reg-pais'));
        if (paisSelect && !paisSelect.value) {
            // Primera visita: resetear país y cargar ciudades
            paisSelect.value = '';
            paisChangeHandler();
        } else if (paisSelect && paisSelect.value) {
            // Volviendo atrás: repoblar dropdown de ciudades pero conservar selección
            const ciudadActual = /** @type {HTMLInputElement | null} */ (document.getElementById('reg-ciudad'))?.value || '';
            poblarCiudades(paisSelect.value);
            // Restaurar ciudad si aún existe en el nuevo dropdown
            if (ciudadActual) {
                const hiddenInput = /** @type {HTMLInputElement} */ (document.getElementById('reg-ciudad'));
                const trigger = /** @type {HTMLElement} */ (document.getElementById('ciudad-trigger'));
                if (hiddenInput) hiddenInput.value = ciudadActual;
                if (trigger) trigger.textContent = ciudadActual;
            }
        }
    }
    // Cargar selectores de fecha al llegar al paso 3
    if (step === 3) {
        cargarSelectoresFecha();
    }
}

function mostrarPasoActual() {
    document.querySelectorAll('.step').forEach(el => { /** @type {HTMLElement} */ (el).style.display = 'none'; });
    const target = /** @type {HTMLElement | null} */ (document.querySelector(`.step[data-step="${currentStep}"]`));
    if (target) target.style.display = 'block';
}

function validateStep(step) {
    const stepContainer = document.querySelector(`.step[data-step="${step}"]`);
    if (!stepContainer) return true;

    // Limpiar errores previos del paso actual
    stepContainer.querySelectorAll('.input-error').forEach(el => el.classList.remove('input-error'));

    // Validar campos requeridos del paso actual (usar data-required)
    const inputs = stepContainer.querySelectorAll('input, select');
    let isValid = true;

    for (let input of inputs) {
        if (input.hasAttribute('required') && !/** @type {HTMLInputElement} */ (input).value.trim()) {
            input.classList.add('input-error');
            isValid = false;
        }
    }

    if (!isValid) {
            showWarning('Completa todos los campos requeridos.');
            return false;
        }

    // 2. Validaciones específicas por paso
    if (step === 2) {
        // País y ciudad - solo validación de campos requeridos (ya cubierta arriba)
    }

    if (step === 3) {
        // Fecha y género - solo validación de campos requeridos (ya cubierta arriba)
    }

    if (step === 4) {
        const emailInput = /** @type {HTMLInputElement} */ (document.getElementById('reg-email'));
        const telefonoInput = /** @type {HTMLInputElement} */ (document.getElementById('reg-telefono'));

        if (emailInput && !esEmailValido(emailInput.value)) {
            marcarInputError(emailInput);
            showWarning('Ingresa un correo electrónico válido.');
            return false;
        }
        if (emailInput && esDominioDesechable(emailInput.value)) {
            marcarInputError(emailInput);
            showWarning('No se permiten correos temporales o desechables. Usa tu correo personal.');
            return false;
        }
        if (emailInput && esTLDSospechoso(emailInput.value)) {
            showWarning('El dominio de tu correo parece inusual. Verifica que sea correcto antes de continuar.');
        }
        if (disponibilidad.email !== true) {
            marcarInputError(emailInput);
            showWarning(disponibilidad.email === false ? 'Este correo ya está registrado. Usa otro.' : 'Espera mientras verificamos el correo...');
            return false;
        }
        if (telefonoInput && !esTelefonoValido(telefonoInput.value)) {
            marcarInputError(telefonoInput);
            showWarning('Ingresa un número de celular venezolano válido (ej. 0414-1234567 o +58 414-1234567).');
            return false;
        }
    }

    if (step === 5) {
        const nombreInput = /** @type {HTMLInputElement} */ (document.getElementById('reg-nombre-artista'));
        const passInput = /** @type {HTMLInputElement} */ (document.getElementById('reg-pass'));

        if (disponibilidad.nombre !== true) {
            marcarInputError(nombreInput);
            showWarning(disponibilidad.nombre === false ? 'Este nombre de usuario ya está en uso. Elige otro.' : 'Espera mientras verificamos el nombre...');
            return false;
        }
        if (passInput) {
            if (passInput.value.length < 8) {
                marcarInputError(passInput);
                showWarning('La contraseña debe tener al menos 8 caracteres.');
                return false;
            }
            const { nivel } = calcularFortalezaPassword(passInput.value);
            if (nivel < NIVEL_MIN_PASSWORD) {
                marcarInputError(passInput);
                showWarning('Tu contraseña es muy débil. Combina mayúsculas, minúsculas, números y símbolos.');
                return false;
            }
        }
    }

    return true;
}

// ============================================
// MANEJO DE VISTAS (LOGIN/REGISTRO)
// ============================================
function showLoginSection() {
    /** @type {HTMLElement} */ (document.getElementById('login-section')).classList.remove('hidden');
    /** @type {HTMLElement} */ (document.getElementById('registro-section')).classList.add('hidden');
    /** @type {HTMLElement} */ (document.getElementById('forgot-section')).classList.add('hidden');
    if (window.volverAlBranding) window.volverAlBranding();
}

function showRegistroSection() {
    /** @type {HTMLElement} */ (document.getElementById('login-section')).classList.add('hidden');
    /** @type {HTMLElement} */ (document.getElementById('registro-section')).classList.remove('hidden');
    /** @type {HTMLElement} */ (document.getElementById('forgot-section')).classList.add('hidden');
    showStep(1);
}

function showForgotSection() {
    /** @type {HTMLElement} */ (document.getElementById('login-section')).classList.add('hidden');
    /** @type {HTMLElement} */ (document.getElementById('registro-section')).classList.add('hidden');
    /** @type {HTMLElement} */ (document.getElementById('forgot-section')).classList.remove('hidden');
    const msgEl = /** @type {HTMLElement} */ (document.getElementById('forgot-msg'));
    if (msgEl) { msgEl.textContent = ''; msgEl.style.display = 'none'; }
    const emailInput = /** @type {HTMLInputElement} */ (document.getElementById('forgot-email'));
    if (emailInput) emailInput.value = '';
}

// ============================================
// EVENT LISTENERS
// ============================================
document.addEventListener('DOMContentLoaded', function() {
    // Verificar si ya está logueado (usando artistaData en vez del token)
    const artistaData = localStorage.getItem(ARTISTA_KEY);
    if (artistaData) {
        // Prevenir bucle de redirección
        const redirectFlag = sessionStorage.getItem('auth_redirect_flag');
        const now = Date.now();
        if (redirectFlag && (now - parseInt(redirectFlag)) < 5000) {
            debugLog.warn('Bucle de redirección detectado. Limpiando sesión.');
            localStorage.removeItem(ARTISTA_KEY);
            sessionStorage.removeItem('auth_redirect_flag');
            return;
        }
        sessionStorage.setItem('auth_redirect_flag', now.toString());
        window.location.href = 'index.html';
        return;
    }
    sessionStorage.removeItem('auth_redirect_flag');

    // Botón para ir a registro
    const btnIrRegistro = /** @type {HTMLElement} */ (document.getElementById('btn-ir-registro'));
    if (btnIrRegistro) {
        btnIrRegistro.addEventListener('click', showRegistroSection);
    }

    // Enlace ¿Olvidaste tu contraseña? → mostrar sección de solicitud
    const btnOlvide = /** @type {HTMLElement} */ (document.getElementById('btn-olvide-contrasena'));
    if (btnOlvide) {
        btnOlvide.addEventListener('click', function(e) {
            e.preventDefault();
            showForgotSection();
        });
    }

    // Reenviar correo de verificación (cuenta sin verificar o enlace vencido)
    const btnReenviar = /** @type {HTMLElement | null} */ (document.getElementById('btn-reenviar-verificacion'));
    if (btnReenviar) {
        btnReenviar.addEventListener('click', async function(e) {
            e.preventDefault();
            const emailInput = /** @type {HTMLInputElement | null} */ (document.getElementById('login-email'));
            const email = emailInput ? emailInput.value.trim() : '';
            if (!email || !esEmailValido(email)) {
                if (emailInput) marcarInputError(emailInput);
                showWarning('Escribe primero tu correo electrónico para reenviar la verificación.');
                return;
            }
            try {
                const data = await apiRequest('/api/artistas/reenviar-verificacion', {
                    method: 'POST',
                    body: JSON.stringify({ email })
                });
                if (data && data.success) {
                    showSuccess(data.message || 'Si el correo está registrado y sin verificar, recibirás un nuevo enlace.');
                } else {
                    showError((data && data.error) || 'No se pudo reenviar el correo de verificación.');
                }
            } catch (error) {
                showError('Error de conexión. Inténtalo más tarde.');
            }
        });
    }

    // Botón volver en la sección de olvidé contraseña
    const btnVolverForgot = /** @type {HTMLElement} */ (document.getElementById('btn-volver-login-from-forgot'));
    if (btnVolverForgot) {
        btnVolverForgot.addEventListener('click', showLoginSection);
    }

    // Formulario de solicitud de restablecimiento
    const forgotForm = /** @type {HTMLFormElement} */ (document.getElementById('solicitar-restablecimiento-form'));
    if (forgotForm) {
        forgotForm.addEventListener('submit', async function(e) {
            e.preventDefault();
            const emailInput = /** @type {HTMLInputElement} */ (document.getElementById('forgot-email'));
            const msgEl = /** @type {HTMLElement} */ (document.getElementById('forgot-msg'));
            const btn = /** @type {HTMLElement} */ (document.getElementById('btn-enviar-reset'));
            const email = emailInput.value.trim();

            if (!esEmailValido(email)) {
                marcarInputError(emailInput);
                msgEl.textContent = 'Ingresa un correo electrónico válido.';
                msgEl.style.color = 'var(--color-danger)';
                msgEl.style.display = 'block';
                return;
            }

            setButtonLoading(btn, true);
            msgEl.style.display = 'none';

            try {
                const data = await apiRequest('/api/artistas/solicitar-restablecimiento', {
                    method: 'POST',
                    body: JSON.stringify({ email })
                });
                setButtonLoading(btn, false);
                if (data.success) {
                    emailInput.value = '';
                    emailInput.classList.remove('input-error');
                    msgEl.textContent = 'Si el correo está registrado, recibirás un enlace en tu bandeja de entrada.';
                    msgEl.style.color = 'var(--color-success)';
                    msgEl.style.display = 'block';
                } else {
                    msgEl.textContent = data.error || 'No se pudo procesar la solicitud. Inténtalo más tarde.';
                    msgEl.style.color = 'var(--color-danger)';
                    msgEl.style.display = 'block';
                }
            } catch (error) {
                setButtonLoading(btn, false);
                msgEl.textContent = 'Error de conexión. Inténtalo más tarde.';
                msgEl.style.color = 'var(--color-danger)';
                msgEl.style.display = 'block';
            }
        });
    }

    // Navegación de pasos del registro (sin transición cinematográfica)
    document.addEventListener('click', function(e) {
        if (e.target instanceof Element && e.target.closest('.nav-btn')) {
            const btn = /** @type {HTMLElement} */ (e.target.closest('.nav-btn'));
            const step = parseInt(btn.dataset.step ?? '0');
            const isPrev = btn.classList.contains('prev-btn');
            
            if (isPrev) {
                if (step === 1) {
                    showLoginSection();
                    return;
                }
                showStep(step - 1);
            } else {
                if (!validateStep(step)) return;
                if (step + 1 <= totalSteps) showStep(step + 1);
            }
        }
    });

    // Cargar ciudades al cambiar de país
    const regPais = /** @type {HTMLElement} */ (document.getElementById('reg-pais'));
    if (regPais) {
        regPais.addEventListener('change', paisChangeHandler);
    }

    // Verificación en tiempo real de email y nombre de usuario
    const regEmail = /** @type {HTMLInputElement} */ (document.getElementById('reg-email'));
    if (regEmail) {
        
        /** @this {HTMLElement} */

        
        regEmail.addEventListener('input', function() {
            const val = this.value.trim().toLowerCase();
            // Advertencia inmediata de dominio desechable
            let msgDesechable = /** @type {HTMLElement | null} */ (this.parentElement?.querySelector('.msg-desechable'));
            if (esEmailValido(val) && esDominioDesechable(val)) {
                if (!msgDesechable) {
                    msgDesechable = document.createElement('div');
                    msgDesechable.className = 'validation-message unavailable msg-desechable';
                    this.parentElement?.appendChild(msgDesechable);
                }
                msgDesechable.textContent = '❌ Correos temporales no permitidos';
                msgDesechable.style.display = 'block';
                this.classList.add('input-unavailable');
            } else {
                if (msgDesechable) msgDesechable.remove();
                this.classList.remove('input-unavailable');
            }
            verificarEmailDebounced(this.value, this);
        });
    }

    const regNombreArtista = /** @type {HTMLInputElement} */ (document.getElementById('reg-nombre-artista'));
    if (regNombreArtista) {
        regNombreArtista.addEventListener('input', function() {
            verificarNombreDebounced(this.value, this);
        });
    }

    // El nombre de usuario se adapta al rol: para no-artistas es el nombre
    // público con el que aparecerán en la comunidad (no un "nombre artístico").
    const regRol = /** @type {HTMLSelectElement} */ (document.getElementById('reg-rol'));
    if (regRol && regNombreArtista) {
        const paso5 = regNombreArtista.closest('.step');
        const subtituloPaso5 = paso5 ? paso5.querySelector('.reg-step-subtitle') : null;
        const actualizarEtiquetaRol = () => {
            const rol = regRol.value;
            const esArtista = rol === 'artista';
            regNombreArtista.placeholder = esArtista ? 'Nombre artístico / de usuario' : 'Nombre público (cómo te verán)';
            if (subtituloPaso5) {
                subtituloPaso5.textContent = esArtista
                    ? 'Elige tu nombre artístico y una contraseña segura.'
                    : 'Elige tu nombre público y una contraseña segura.';
            }
        };
        regRol.addEventListener('change', actualizarEtiquetaRol);
        actualizarEtiquetaRol();
    }

    // Medidor de fortaleza de contraseña en tiempo real
    const regPass = /** @type {HTMLInputElement} */ (document.getElementById('reg-pass'));
    if (regPass) {
        regPass.addEventListener('input', function() {
            actualizarMedidorPassword(this.value);
        });
    }

    // Limpiar borde rojo al escribir/cambiar en cualquier input o select
    document.querySelectorAll('#login-form input, #registro-form input, #registro-form select').forEach(el => {
        const evento = el.tagName === 'SELECT' ? 'change' : 'input';
        
        el.addEventListener(evento, function() {
            el.classList.remove('input-error');
        });
    });

    // Mostrar/ocultar contraseña
    document.querySelectorAll('.toggle-password').forEach(btn => {
        
        btn.addEventListener('click', function() {
            const targetId = /** @type {HTMLElement} */ (btn).dataset.target ?? '';
            const input = /** @type {HTMLInputElement | null} */ (document.getElementById(targetId));
            if (!input) return;
            const isPassword = input.type === 'password';
            input.type = isPassword ? 'text' : 'password';
            btn.classList.toggle('visible', isPassword);
            btn.setAttribute('aria-label', isPassword ? 'Ocultar contraseña' : 'Mostrar contraseña');
        });
    });

    // Formulario de login
    const loginForm = /** @type {HTMLFormElement} */ (document.getElementById('login-form'));
    if (loginForm) {
        loginForm.addEventListener('submit', async function(e) {
            e.preventDefault();
            const emailInput = /** @type {HTMLInputElement} */ (document.getElementById('login-email'));
            const passInput = /** @type {HTMLInputElement} */ (document.getElementById('login-pass'));
            const email = emailInput.value;
            const password = passInput.value;

            // Validación de formato antes de enviar
            emailInput.classList.remove('input-error');
            passInput.classList.remove('input-error');
            if (!esEmailValido(email)) {
                marcarInputError(emailInput);
                showWarning('Ingresa un correo electrónico válido.');
                return;
            }
            if (!password) {
                marcarInputError(passInput);
                showWarning('Ingresa tu contraseña.');
                return;
            }

            const submitBtn = loginForm.querySelector('button[type="submit"]');
            setButtonLoading(submitBtn, true);
            try {
                const result = await login(email, password);
                if (result.success) {
                    setButtonLoading(submitBtn, false);
                    // ¿Guardar el inicio de sesión en este dispositivo?
                    // Se pregunta cuando NO hay sesión guardada o cuando la
                    // sesión guardada pertenece a OTRA cuenta (para no
                    // sobrescribirla en silencio).
                    const identGuardada = obtenerIdentidadUsuario();
                    const mismaCuenta = !!identGuardada && identGuardada.email === email;
                    if (!haySesionGuardada() || !mismaCuenta) {
                        const guardar = await showConfirmChoice(
                            '¿Deseas guardar tu inicio de sesión en este dispositivo?',
                            'Sí', 'No'
                        );
                        if (guardar) {
                            const nombre = decodeHTMLEntities((result.artista && result.artista.nombre_artista) || '') || email.split('@')[0];
                            const foto = (result.artista && result.artista.foto_perfil) || '';
                            const res = await guardarSesionEnDispositivo(email, password, nombre, foto);
                            if (!res.success) showWarning(res.error);
                            else if (res.bioWarning) showInfo(res.bioWarning);
                            // Persistir el token: la sesión sobrevive al cerrar la app
                            if (result.token) {
                                try { localStorage.setItem('creatio_auth_token_persist', result.token); } catch (e) {}
                            }
                        } else {
                            // "No": no guardar ESTA cuenta. Si había otra cuenta
                            // guardada, se conserva (el avatar seguirá mostrándola).
                            if (!haySesionGuardada()) borrarSesionGuardada();
                            try { localStorage.removeItem('creatio_auth_token_persist'); } catch (e) {}
                        }
                    } else {
                        // La misma cuenta ya estaba guardada: refrescar en silencio
                        await guardarSesionEnDispositivo(email, password,
                            identGuardada.nombre || email.split('@')[0],
                            identGuardada.foto || '');
                        if (result.token) {
                            try { localStorage.setItem('creatio_auth_token_persist', result.token); } catch (e) {}
                        }
                    }
                    limpiarOlvidoExplicito();
                    showSuccess('¡Inicio de sesión exitoso!');
                    setTimeout(() => {
                        window.location.href = 'index.html';
                    }, 1000);
                } else {
                    setButtonLoading(submitBtn, false);
                    mostrarErrores(result);
                }
            } catch (error) {
                setButtonLoading(submitBtn, false);
                showError('Error de conexión. Inténtalo más tarde.');
            }
        });
    }

    // Formulario de registro
    const registroForm = /** @type {HTMLFormElement} */ (document.getElementById('registro-form'));
    if (registroForm) {
        registroForm.addEventListener('submit', async function(e) {
            e.preventDefault();
            
            // Re-validar todos los pasos al enviar (sin showStep para no limpiar errores)
            if (!validateStep(1)) { currentStep = 1; mostrarPasoActual(); return; }
            if (!validateStep(2)) { currentStep = 2; mostrarPasoActual(); return; }
            if (!validateStep(3)) { currentStep = 3; mostrarPasoActual(); return; }
            if (!validateStep(4)) { currentStep = 4; mostrarPasoActual(); return; }
            if (!validateStep(5)) { currentStep = 5; mostrarPasoActual(); return; }

            // Validaciones adicionales que validateStep no cubre
            const emailInput = /** @type {HTMLInputElement} */ (document.getElementById('reg-email'));
            if (emailInput && disponibilidad.email !== true) {
                showWarning('El correo electrónico ya está registrado o no se ha verificado aún. Usa otro.');
                currentStep = 4; mostrarPasoActual(); return;
            }
            const nombreInput = /** @type {HTMLInputElement} */ (document.getElementById('reg-nombre-artista'));
            if (nombreInput && disponibilidad.nombre !== true) {
                showWarning('El nombre de artista ya está en uso o no se ha verificado aún. Elige otro.');
                currentStep = 5; mostrarPasoActual(); return;
            }
            
            const nombre_artista = /** @type {HTMLInputElement} */ (document.getElementById('reg-nombre-artista')).value;
            const nombres = /** @type {HTMLInputElement} */ (document.getElementById('reg-nombres')).value;
            const apellidos = /** @type {HTMLInputElement} */ (document.getElementById('reg-apellidos')).value;
            const nombre_real = `${nombres} ${apellidos}`.trim();
            // El nombre y los apellidos reales son OBLIGATORIOS (se muestran en el perfil).
            // `required` en el HTML no basta: con solo espacios el campo pasa y quedaria vacio.
            if (!nombres.trim() || !apellidos.trim()) {
                showWarning('Los nombres y apellidos reales son obligatorios.');
                currentStep = 1;
                mostrarPasoActual();
                const vacio = /** @type {HTMLInputElement | null} */ (document.getElementById(!nombres.trim() ? 'reg-nombres' : 'reg-apellidos'));
                if (vacio) vacio.focus();
                return;
            }
            const email = /** @type {HTMLInputElement} */ (document.getElementById('reg-email')).value;
            const password = /** @type {HTMLInputElement} */ (document.getElementById('reg-pass')).value;
            const telefono = normalizarTelefonoVE(/** @type {HTMLInputElement} */ (document.getElementById('reg-telefono')).value);
            const genero = /** @type {HTMLInputElement} */ (document.getElementById('reg-genero')).value;
            const dia = /** @type {HTMLInputElement} */ (document.getElementById('reg-dia')).value;
            const mes = /** @type {HTMLInputElement} */ (document.getElementById('reg-mes')).value;
            const ano = /** @type {HTMLInputElement} */ (document.getElementById('reg-ano')).value;
            // Rol elegido en el registro (artista por defecto si no hay selector)
            const rolSel = /** @type {HTMLSelectElement} */ (document.getElementById('reg-rol'));
            const rol = rolSel ? rolSel.value : 'artista';
            
            if (!dia || !mes || !ano) {
                showWarning("Todos los campos de fecha son obligatorios.");
                return;
            }
            const fechaNac = new Date(Number(ano), Number(mes) - 1, Number(dia));
            if (fechaNac.getFullYear() != Number(ano) || fechaNac.getMonth() != Number(mes) - 1 || fechaNac.getDate() != Number(dia)) {
                showWarning("La fecha seleccionada no es válida.");
                return;
            }
            const hoy = new Date();
            let edad = hoy.getFullYear() - fechaNac.getFullYear();
            const mesDiff = hoy.getMonth() - fechaNac.getMonth();
            if (mesDiff < 0 || (mesDiff === 0 && hoy.getDate() < fechaNac.getDate())) edad--;
            if (edad < 18) {
                showWarning("Debes tener al menos 18 años para registrarte.");
                return;
            }
            const fecha_nacimiento = `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;

            const pais = /** @type {HTMLInputElement} */ (document.getElementById('reg-pais')).value;
            const ciudad = /** @type {HTMLInputElement} */ (document.getElementById('reg-ciudad')).value;

            const submitBtn = /** @type {HTMLElement} */ (document.getElementById('btn-registrarse-final'));
            setButtonLoading(submitBtn, true);
            try {
                const result = await register(
                    nombre_artista, nombre_real, email, password, telefono, pais, ciudad, fecha_nacimiento, genero, rol
                );

                if (result.success) {
                    showSuccess("¡Registro exitoso! Te hemos enviado un correo de confirmación. Por favor revisa tu bandeja de entrada y SPAM.");
                    registroForm.reset();
                    disponibilidad.email = null;
                    disponibilidad.nombre = null;
                    actualizarMedidorPassword('');
                    showStep(1);
                    showLoginSection();
                    setButtonLoading(submitBtn, false);
                } else {
                    setButtonLoading(submitBtn, false);
                    mostrarErrores(result);
                }
            } catch (error) {
                setButtonLoading(submitBtn, false);
                showError('Error de conexión. Inténtalo más tarde.');
            }
        });
    }

    // Inicializar en paso 1
    showStep(1);

    // ============================================
    // MODO OSCURO — delegado a theme.js (compatible con index.html y auth.html)
    setupDarkModeToggle();

    // ============================================
    // SLIDESHOW DE FONDO — cambia cada 15 segundos
    // ============================================
    const slides = /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.auth-bg-slide'));
    const label = document.querySelector('.auth-slide-label');
    const labelName = label?.querySelector('.auth-slide-name');
    const labelMuni = label?.querySelector('.auth-slide-municipio');
    const labelBandera = /** @type {HTMLImageElement | null} */ (label?.querySelector('.auth-slide-bandera'));
    const counterNav = document.querySelector('.auth-slide-counter-nav');
    const labelCounter = counterNav?.querySelector('.auth-slide-counter');
    const totalSlides = slides.length;

    if (slides.length > 1) {
        let currentSlide = 0;
        /** @type {number | undefined} */
let slideInterval;
        /** @type {number | undefined} */

        let labelTimeout;

        function updateLabel(index) {
            if (!label) return;
            const name = slides[index].dataset.name || '';
            const muni = slides[index].dataset.municipio || '';
            const bandera = slides[index].dataset.bandera || '';
            if (labelName) labelName.textContent = name;
            if (labelMuni) labelMuni.textContent = muni;
            if (labelCounter) labelCounter.textContent = (index + 1) + '/' + totalSlides;
            if (labelBandera) {
                labelBandera.src = bandera ? 'iconos/banderas/' + bandera : '';
                labelBandera.alt = muni || name;
            }
            label.classList.add('visible');
            clearTimeout(labelTimeout);
            labelTimeout = setTimeout(() => label.classList.remove('visible'), 5500);
        }

        function showSlide(index) {
            slides.forEach(s => s.classList.remove('active'));
            slides[index].classList.add('active');
            updateLabel(index);
        }

        function resetInterval() {
            clearInterval(slideInterval);
            slideInterval = setInterval(() => {
                currentSlide = (currentSlide + 1) % slides.length;
                showSlide(currentSlide);
            }, 8000);
        }

        function goTo(index) {
            currentSlide = index;
            showSlide(currentSlide);
            resetInterval();
        }

        // Mostrar la primera
        showSlide(0);
        resetInterval();

        // Navegación manual
        const prevBtn = document.querySelector('.auth-slide-prev');
        const nextBtn = document.querySelector('.auth-slide-next');
        if (prevBtn) prevBtn.addEventListener('click', () => {
            const idx = (currentSlide - 1 + slides.length) % slides.length;
            goTo(idx);
        });
        if (nextBtn) nextBtn.addEventListener('click', () => {
            const idx = (currentSlide + 1) % slides.length;
            goTo(idx);
        });
    }
});

// ============================================
// REINGRESO CON SESIÓN GUARDADA (avatar + nombre)
// ============================================

// Muestra debajo del formulario el avatar + nombre del usuario con sesión
// guardada. Al pulsarlo se pide la verificación del sistema (huella/patrón/PIN)
// y se reingresa automáticamente. Requiere: WebAuthn disponible + sesión
// guardada + biometría registrada.
function actualizarUIbiometrica() {
    const wrapper = /** @type {HTMLElement} */ (document.getElementById('login-biometrico-wrapper'));
    if (!wrapper) return;
    const ident = obtenerIdentidadUsuario();
    const mostrar = biometriaDisponible() && haySesionGuardada() && biometriaRegistrada() && ident;
    wrapper.classList.toggle('hidden', !mostrar);
    if (!mostrar) return;
    const img = /** @type {HTMLImageElement} */ (document.getElementById('login-bio-avatar'));
    if (img) img.src = (ident.foto && ident.foto.startsWith('http')) ? ident.foto : 'iconos/avatar-default.svg';
    const nombre = /** @type {HTMLInputElement} */ (document.getElementById('login-bio-nombre'));
    if (nombre) nombre.textContent = ident.nombre;
}

document.addEventListener('DOMContentLoaded', () => {
    actualizarUIbiometrica();

    // Botón avatar + nombre: entra con huella/patrón/PIN
    const btnBio = /** @type {HTMLElement} */ (document.getElementById('btn-login-biometrico'));
    if (btnBio) {
        btnBio.addEventListener('click', async () => {
            const ok = await desbloquearConBiometria();
            if (!ok) {
                showWarning('No se pudo verificar tu identidad (verificación cancelada o sin huella/patrón/PIN configurado en el dispositivo).');
                return;
            }
            const creds = await obtenerCredencialesRecordadas();
            if (!creds) {
                showWarning('No hay credenciales guardadas en este dispositivo. Inicia sesión con tu contraseña.');
                return;
            }
            setButtonLoading(btnBio, true);
            const result = await login(creds.email, creds.password);
            setButtonLoading(btnBio, false);
            if (result.success) {
                // Renovar la sesión persistente tras reingresar con biometría
                if (result.token) {
                    try { localStorage.setItem('creatio_auth_token_persist', result.token); } catch (e) {}
                }
                limpiarOlvidoExplicito();
                showSuccess('¡Inicio de sesión exitoso!');
                setTimeout(() => { window.location.href = 'index.html'; }, 800);
            } else {
                borrarSesionGuardada();
                actualizarUIbiometrica();
                mostrarErrores(result);
            }
        });
    }
});
