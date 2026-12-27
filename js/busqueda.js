// @ts-check
// js/busqueda.js
// Búsqueda de artistas en una sección (panel) que se abre desde el icono de la
// lupa del header. Resultados en tiempo real con debounce.

import { apiRequest } from './config.js?v=29a6813d18';
import { debounce, escapeHtml, debugLog, safeImgUrl, srcsetCloudinary, cloudinaryUrl, decodeHTMLEntities } from './utils.js?v=6fc6bda81b';
import { showWarning, showError } from './notificaciones.js?v=a2dfb905a6';
import { triggerRefreshGrid } from './galeria-ui.js?v=ff16337f61';

/**
 * Configura el buscador de artistas.
 * @param {Function} verPerfilUsuarioFn - función para navegar al perfil del usuario
 * @param {Function} mostrarResultadosBusquedaFn - función para mostrar resultados full
 * @param {Function} abrirExplorarFn - función para mostrar la sección Explorar junto al buscador
 */
export function setupBuscador(verPerfilUsuarioFn, mostrarResultadosBusquedaFn, abrirExplorarFn) {
    const navLupa = document.getElementById('btn-buscar');            // nav: abre Explorar (sin buscador)
    const headerLupa = document.getElementById('btn-lupa-explorar');  // header: abre el buscador (modo B)
    const panel = document.getElementById('search-panel');
    const cerrarBtn = document.getElementById('search-close');
    // `getElementById` devuelve HTMLElement: aquí hace falta el tipo del input para leer
    // `.value` sin que el chequeo se queje (y para que un cambio futuro no lo rompa).
    const searchInput = /** @type {HTMLInputElement | null} */ (document.getElementById('search-input'));
    const resultados = document.getElementById('search-results-dropdown');

    if (!searchInput || !resultados) {
        debugLog.warn('Buscador: elementos no encontrados');
        return;
    }

    // Cierra SOLO el buscador (panel): Explorar sigue abierto con sus
    // etiquetas y grid. La clase search-abierto (Explorar) la gestiona
    // activarExplorar / actualizarVisibilidadIconosHeader.
    const cerrarPanel = () => {
        if (panel) panel.classList.add('hidden');
        if (panel) panel.classList.remove('modo-busqueda');
        document.body.classList.remove('search-escribiendo');
        searchInput.value = '';
        if (actualizarBordeNeon) actualizarBordeNeon();
        resultados.innerHTML = '';
        if (searchInput && document.activeElement === searchInput) searchInput.blur();
    };

    // Lupa del NAV: abre Explorar (grid + etiquetas) SIN el buscador.
    // Si Explorar ya está abierto, refresca el grid (patrón del icono Cavents).
    const abrirExplorar = async () => {
        if (panel && !panel.classList.contains('hidden')) {
            cerrarPanel(); // el buscador abierto se cierra, vuelve a Explorar
            return;
        }
        if (document.body.classList.contains('search-abierto')) {
            try { await triggerRefreshGrid(); } catch (e) { debugLog.warn('Refresh desde lupa nav:', e); }
            return;
        }
        let ok = true;
        if (abrirExplorarFn) ok = await abrirExplorarFn();
        if (ok === false) return; // (p.ej. confirmarDescartarCambios canceló)
        // activarExplorar ya añade search-abierto y muestra la lupa del header
        document.body.classList.remove('search-escribiendo');
    };
    if (navLupa) navLupa.addEventListener('click', abrirExplorar);

    // Lupa del HEADER: abre el buscador en modo B (flecha <, velo, resultados),
    // tal cual al tocar el input. Si ya está abierto, refresca el grid.
    const abrirBusqueda = async () => {
        if (panel && !panel.classList.contains('hidden')) {
            try { await triggerRefreshGrid(); } catch (e) { debugLog.warn('Refresh desde lupa header:', e); }
            return;
        }
        // Por seguridad: asegurar Explorar abierto (la lupa solo es visible ahí)
        if (!document.body.classList.contains('search-abierto')) {
            if (abrirExplorarFn) await abrirExplorarFn();
        }
        if (panel) panel.classList.remove('hidden');
        if (panel) panel.classList.add('modo-busqueda');
        document.body.classList.add('search-escribiendo');
        // Sin autofocus programático retardado: enfocar ahora abre el teclado
        // igual que al tocar el input (modo B completo).
        searchInput.focus();
    };
    if (headerLupa) headerLupa.addEventListener('click', abrirBusqueda);

    // Al tocar el input se entra al "modo búsqueda" (estado B):
    // el grid queda semitransparente, aparecen los resultados
    // y se muestra la flecha < para volver al grid.
    /** @type {number | undefined} */
    let timeoutResultados;
    const entrarModoBusqueda = () => {
        if (panel) panel.classList.add('modo-busqueda');
        document.body.classList.add('search-escribiendo');
        // Si se vuelve a entrar antes de que termine el fade-out, cancelarlo
        clearTimeout(timeoutResultados);
        resultados.classList.remove('resultados-saliendo');
    };
    searchInput.addEventListener('focus', entrarModoBusqueda);

    // La flecha < cierra el buscador y vuelve a Explorar (etiquetas + grid)
    const volverAlGrid = () => {
        cerrarPanel();
    };
    if (cerrarBtn) cerrarBtn.addEventListener('click', volverAlGrid);

    // Auto-cerrar al tocar fuera del panel (otro botón del nav, una obra, etc.)
    // EXCEPCIÓN: los botones que cambian el modo claro/oscuro NO cierran el
    // buscador (el carrusel de etiquetas debe seguir visible al cambiar el tema).
    const botonesModo = ['btn-dark-mode', 'config-dark-mode', 'auth-dark-mode-btn'];
    document.addEventListener('click', (e) => {
        if (!panel || panel.classList.contains('hidden')) return;
        // `contains` necesita un Node: el target de un evento puede ser cualquier cosa
        // (window, document...). Comprobarlo evita un TypeError al tocar fuera.
        const objetivo = e.target instanceof Node ? e.target : null;
        if (objetivo && panel.contains(objetivo)) return;
        if (objetivo && navLupa && navLupa.contains(objetivo)) return;
        if (objetivo && headerLupa && headerLupa.contains(objetivo)) return;
        for (const id of botonesModo) {
            const el = document.getElementById(id);
            if (el && objetivo && el.contains(objetivo)) return;
        }
        cerrarPanel();
    });

    // Renderizar resultados dentro del panel
    const renderizarResultados = (usuarios) => {
        resultados.innerHTML = '';
        if (!usuarios || usuarios.length === 0) {
            resultados.innerHTML = '<div class="search-no-results">No se encontraron artistas</div>';
            return;
        }
        usuarios.forEach(usuario => {
            const item = document.createElement('div');
            item.className = 'search-result-item';

            let avatarHTML = '';
            const nombreMostrado = decodeHTMLEntities(usuario.nombre_artista || '') || 'Artista';
            const nombreRealMostrado = decodeHTMLEntities(usuario.nombre_real || '');
            if (usuario.foto_perfil) {
                avatarHTML = `<img style="--avatar-color:${usuario.color_avatar || usuario.autor_color || ''}" src="${cloudinaryUrl(safeImgUrl(usuario.foto_perfil), 96)}" srcset="${srcsetCloudinary(safeImgUrl(usuario.foto_perfil), [48, 96, 144])}" sizes="44px" decoding="async" loading="lazy" alt="${escapeHtml(nombreMostrado)}" class="search-result-avatar">`;
            } else {
                const inicial = nombreMostrado.charAt(0).toUpperCase() || '?';
                avatarHTML = `<div class="search-result-avatar-placeholder" style="--avatar-color:${usuario.color_avatar || usuario.autor_color || ''}">${escapeHtml(inicial)}</div>`;
            }
            const nombreReal = nombreRealMostrado ? `<div class="search-result-real-name">${escapeHtml(nombreRealMostrado)}</div>` : '';

            item.innerHTML = `
                ${avatarHTML}
                <div class="search-result-info">
                    <div class="search-result-name">${escapeHtml(nombreMostrado)}</div>
                    ${nombreReal}
                </div>
            `;
            item.addEventListener('click', () => {
                cerrarPanel();
                if (verPerfilUsuarioFn) verPerfilUsuarioFn(usuario.id);
            });
            resultados.appendChild(item);
        });
    };

    // Búsqueda en tiempo real
    const buscarUsuariosTiempoReal = async (query) => {
        // El backend exige mínimo 2 caracteres; con 1 no se llama (antes daba 400).
        if (query.length < 2) {
            resultados.innerHTML = '';
            return;
        }
        try {
            const data = await apiRequest(`/api/artistas/buscar?q=${encodeURIComponent(query)}`);
            renderizarResultados((data && data.success && Array.isArray(data.usuarios)) ? data.usuarios : []);
        } catch (error) {
            debugLog.error('Error en búsqueda en tiempo real:', error);
            resultados.innerHTML = '';
        }
    };

    const buscarConDebounce = debounce((query) => {
        buscarUsuariosTiempoReal(query);
    }, 400);

    searchInput.addEventListener('input', (e) => {
        // El target de un input puede no ser el input (o ser null): se comprueba para no
        // leer `.value` de algo que no lo tiene (daba TypeError).
        if (!(e.target instanceof HTMLInputElement)) return;
        buscarConDebounce(e.target.value.trim());
    });

    // Borde neon mientras haya texto escrito en el buscador
    const inputWrapper = searchInput.closest('.search-input-wrapper') || searchInput.parentElement;
    const actualizarBordeNeon = () => {
        if (inputWrapper) inputWrapper.classList.toggle('escribiendo', searchInput.value.trim().length > 0);
    };
    searchInput.addEventListener('input', actualizarBordeNeon);

    // Enter: abrir la sección de resultados completos
    searchInput.addEventListener('keypress', (e) => {
        if (e.key !== 'Enter') return;
        const query = searchInput.value.trim();
        if (query.length < 2) {
            showWarning('El término de búsqueda debe tener al menos 2 caracteres');
            return;
        }
        apiRequest(`/api/artistas/buscar?q=${encodeURIComponent(query)}`)
            .then(response => {
                if (response && response.success && Array.isArray(response.usuarios) && response.usuarios.length > 0) {
                    cerrarPanel();
                    if (mostrarResultadosBusquedaFn) mostrarResultadosBusquedaFn(response.usuarios);
                } else {
                    showWarning('No se encontraron usuarios con ese nombre');
                }
            })
            .catch(error => {
                debugLog.error('Error al buscar usuarios:', error);
                showError('Error al buscar usuarios. Por favor intenta nuevamente.');
            });
    });
}
