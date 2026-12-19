/**
 * Configuración › Mi página: el dueño personaliza la página pública de su
 * lavadero y la ve cambiar en vivo al lado. Lo demás (servicios, precios,
 * horario, dirección) sale de lo que ya tiene en Qlarity.
 *
 * Las imágenes se guardan apenas se suben; los textos y el color, con
 * «Guardar cambios». Backend: modules/pagina/pagina.ts.
 */
import { Copy, ExternalLink, ImagePlus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from '../lib/api';
import { achicarImagen } from '../lib/imagenes';
import { useToast } from './ui';
import PaginaLavadero, { COLOR_POR_DEFECTO, type DatosPagina } from './PaginaLavadero';

interface Config {
  slug: string;
  direccionCorta: boolean;
  imagenesActivas: boolean;
  color: string | null;
  eslogan: string | null;
  sobre: string | null;
  instagram: string | null;
  logo: string | null;
  portada: string | null;
  fotos: { ruta: string; url: string | null }[];
}

const MAX_FOTOS = 8;
const COLORES = ['#C8A766', '#1A73E8', '#0F9D58', '#D93025', '#F4B400', '#7B1FA2', '#00838F', '#202124'];

const mensaje = (e: unknown, def: string) => (e instanceof ApiError ? e.message : (e as Error).message) || def;

export default function EditorPagina() {
  const toast = useToast();
  const [cfg, setCfg] = useState<Config | null>(null);
  const [base, setBase] = useState<DatosPagina | null>(null);
  const [form, setForm] = useState({ color: COLOR_POR_DEFECTO, eslogan: '', sobre: '', instagram: '' });
  const [guardando, setGuardando] = useState(false);
  const [subiendo, setSubiendo] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    const c = await api<Config>('/tenants/me/pagina');
    setCfg(c);
    setForm({ color: c.color ?? COLOR_POR_DEFECTO, eslogan: c.eslogan ?? '', sobre: c.sobre ?? '', instagram: c.instagram ? `@${c.instagram}` : '' });
    setBase(await api<DatosPagina>(`/publico/lavaderos/${c.slug}/pagina`));
  }, []);
  useEffect(() => {
    cargar().catch((e) => toast.error(mensaje(e, 'No se pudo cargar tu página')));
  }, [cargar, toast]);

  // La vista previa: lo guardado, con lo que se está escribiendo encima.
  const vista = useMemo<DatosPagina | null>(() => {
    if (!base || !cfg) return null;
    return {
      ...base,
      color: form.color,
      eslogan: form.eslogan.trim() || null,
      sobre: form.sobre.trim() || null,
      instagram: form.instagram.trim().replace(/^@/, '') || null,
      logo: cfg.logo,
      portada: cfg.portada,
      fotos: cfg.fotos,
    };
  }, [base, cfg, form]);

  if (!cfg || !vista) return <div className="bg-white rounded-xl p-8 h-48 animate-pulse" />;

  const url = `${window.location.origin}/${cfg.direccionCorta ? cfg.slug : `reservar/${cfg.slug}`}`;
  const cambiado =
    form.color !== (cfg.color ?? COLOR_POR_DEFECTO) || form.eslogan !== (cfg.eslogan ?? '') ||
    form.sobre !== (cfg.sobre ?? '') || form.instagram.replace(/^@/, '') !== (cfg.instagram ?? '');

  const guardar = async () => {
    setGuardando(true);
    try {
      const c = await api<Config>('/tenants/me/pagina', {
        method: 'PATCH',
        body: { color: form.color, eslogan: form.eslogan, sobre: form.sobre, instagram: form.instagram },
      });
      setCfg(c);
      setForm({ color: c.color ?? COLOR_POR_DEFECTO, eslogan: c.eslogan ?? '', sobre: c.sobre ?? '', instagram: c.instagram ? `@${c.instagram}` : '' });
      toast.success('Página actualizada');
    } catch (e) {
      toast.error(mensaje(e, 'No se pudo guardar'));
    } finally {
      setGuardando(false);
    }
  };

  const subir = async (tipo: 'logo' | 'portada' | 'foto', archivos: FileList | null) => {
    if (!archivos?.length) return;
    setSubiendo(tipo);
    try {
      const lista = tipo === 'foto' ? Array.from(archivos).slice(0, MAX_FOTOS - cfg.fotos.length) : [archivos[0]];
      for (const archivo of lista) {
        const blob = tipo === 'logo'
          ? await achicarImagen(archivo, 512, 'image/png')
          : await achicarImagen(archivo, 1600, 'image/jpeg');
        await api(`/tenants/me/pagina/imagen?tipo=${tipo}`, { method: 'POST', body: blob });
      }
      setCfg(await api<Config>('/tenants/me/pagina'));
    } catch (e) {
      toast.error(mensaje(e, 'No se pudo subir la imagen'));
    } finally {
      setSubiendo(null);
    }
  };

  const quitar = async (tipo: 'logo' | 'portada' | 'foto', ruta?: string) => {
    try {
      await api(`/tenants/me/pagina/imagen?tipo=${tipo}${ruta ? `&ruta=${encodeURIComponent(ruta)}` : ''}`, { method: 'DELETE' });
      setCfg(await api<Config>('/tenants/me/pagina'));
    } catch (e) {
      toast.error(mensaje(e, 'No se pudo borrar'));
    }
  };

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Enlace copiado');
    } catch {
      toast.error('No se pudo copiar. Selecciónalo y cópialo a mano.');
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
      <div className="space-y-5">
        <Tarjeta titulo="Tu página">
          <p className="text-sm text-gray-600">
            La página de tu lavadero en internet: servicios y precios, horario, cómo llegar y el botón para reservar.
            Compártela en tu Instagram, en Google Maps y por WhatsApp.
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <code data-testid="enlace-pagina" className="flex-1 min-w-0 truncate px-3 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-900">
              {url}
            </code>
            <div className="flex gap-2">
              <button type="button" onClick={copiar} className="inline-flex items-center gap-2 px-4 py-2.5 bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold rounded-lg transition">
                <Copy size={16} aria-hidden="true" /> Copiar
              </button>
              <a href={url} target="_blank" rel="noopener" className="inline-flex items-center gap-2 px-4 py-2.5 border border-gray-200 text-gray-800 text-sm font-semibold rounded-lg hover:bg-gray-100 transition">
                <ExternalLink size={16} aria-hidden="true" /> Ver mi página
              </a>
            </div>
          </div>
        </Tarjeta>

        <Tarjeta titulo="Tu marca">
          {!cfg.imagenesActivas && (
            <p role="alert" className="text-xs bg-orange-50 border border-orange-600/40 text-orange-900 rounded-lg px-3 py-2">
              Las imágenes todavía no están activas en este servidor. Puedes cambiar el color y los textos.
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <CampoImagen
              etiqueta="Logo"
              ayuda="Cuadrado, idealmente con fondo transparente."
              url={cfg.logo}
              activo={cfg.imagenesActivas}
              cargando={subiendo === 'logo'}
              onElegir={(f) => void subir('logo', f)}
              onQuitar={() => void quitar('logo')}
            />
            <CampoImagen
              etiqueta="Foto de portada"
              ayuda="Horizontal: la fachada o tu mejor trabajo."
              url={cfg.portada}
              activo={cfg.imagenesActivas}
              cargando={subiendo === 'portada'}
              onElegir={(f) => void subir('portada', f)}
              onQuitar={() => void quitar('portada')}
              ancha
            />
          </div>

          <fieldset>
            <legend className="block text-xs font-medium text-gray-600 mb-2">Color de tu marca</legend>
            <div className="flex flex-wrap items-center gap-2">
              {COLORES.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Color ${c}`}
                  aria-pressed={form.color.toLowerCase() === c.toLowerCase()}
                  onClick={() => setForm((f) => ({ ...f, color: c }))}
                  className={`w-9 h-9 rounded-full border-2 transition ${form.color.toLowerCase() === c.toLowerCase() ? 'border-gray-900 scale-110' : 'border-transparent'}`}
                  style={{ backgroundColor: c }}
                />
              ))}
              <label className="inline-flex items-center gap-2 text-xs text-gray-600 ml-1">
                Otro
                <input
                  type="color"
                  value={form.color}
                  onChange={(e) => setForm((f) => ({ ...f, color: e.target.value.toUpperCase() }))}
                  className="w-9 h-9 rounded-sm border border-gray-200 bg-transparent cursor-pointer"
                />
              </label>
            </div>
          </fieldset>
        </Tarjeta>

        <Tarjeta titulo="Lo que dices de tu lavadero">
          <Campo etiqueta="Eslogan" id="pg-eslogan" max={120} valor={form.eslogan} onCambio={(v) => setForm((f) => ({ ...f, eslogan: v }))} placeholder="Tu carro como nuevo, en una hora" />
          <Campo
            etiqueta="Sobre nosotros"
            id="pg-sobre"
            max={700}
            valor={form.sobre}
            onCambio={(v) => setForm((f) => ({ ...f, sobre: v }))}
            placeholder="Desde cuándo lavan, qué los hace distintos, si atienden con cita o por orden de llegada…"
            largo
          />
          <Campo etiqueta="Instagram" id="pg-instagram" max={60} valor={form.instagram} onCambio={(v) => setForm((f) => ({ ...f, instagram: v }))} placeholder="@tulavadero" />
          <p className="text-xs text-gray-500">
            Los servicios, precios, horario, dirección y teléfono salen de las otras pestañas de Configuración.
          </p>
          <button
            type="button"
            onClick={() => void guardar()}
            disabled={!cambiado || guardando}
            className="w-full sm:w-auto bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold px-6 py-2.5 rounded-lg transition disabled:opacity-50"
          >
            {guardando ? 'Guardando…' : cambiado ? 'Guardar cambios' : 'Guardado'}
          </button>
        </Tarjeta>

        <Tarjeta titulo={`Fotos de tu trabajo (${cfg.fotos.length} de ${MAX_FOTOS})`}>
          <p className="text-xs text-gray-500">
            Lo que más vende: antes y después, el brillo, los detalles. Evita que se vean placas o caras de tus clientes si
            no te dieron permiso.
          </p>
          <ul className="grid grid-cols-3 sm:grid-cols-4 gap-2">
            {cfg.fotos.map((f, i) => (
              <li key={f.ruta} className="relative aspect-square rounded-lg overflow-hidden bg-gray-100">
                <img src={f.url ?? ''} alt={`Foto ${i + 1}`} className="w-full h-full object-cover" />
                <button
                  type="button"
                  onClick={() => void quitar('foto', f.ruta)}
                  aria-label={`Borrar la foto ${i + 1}`}
                  className="absolute top-1 right-1 p-1.5 rounded-md bg-black/60 text-white hover:bg-black/80"
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
            {cfg.fotos.length < MAX_FOTOS && cfg.imagenesActivas && (
              <li>
                <ElegirArchivo etiqueta="Agregar fotos" multiple cargando={subiendo === 'foto'} onElegir={(f) => void subir('foto', f)}>
                  <span className="aspect-square w-full flex flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-gray-200 text-gray-500 hover:border-gray-300 text-xs">
                    <ImagePlus size={20} aria-hidden="true" />
                    {subiendo === 'foto' ? 'Subiendo…' : 'Agregar'}
                  </span>
                </ElegirArchivo>
              </li>
            )}
          </ul>
        </Tarjeta>
      </div>

      <section aria-label="Vista previa" className="xl:sticky xl:top-4">
        <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Vista previa</p>
        <div className="border border-gray-200 rounded-2xl overflow-auto max-h-[80vh] max-w-md mx-auto xl:max-w-none" data-testid="vista-previa">
          <PaginaLavadero datos={vista} vistaPrevia />
        </div>
      </section>
    </div>
  );
}

function Tarjeta({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className="bg-white rounded-xl border border-gray-100 p-5 space-y-4">
      <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{titulo}</p>
      {children}
    </div>
  );
}

function Campo({ etiqueta, id, valor, onCambio, max, placeholder, largo }: {
  etiqueta: string; id: string; valor: string; onCambio(v: string): void; max: number; placeholder?: string; largo?: boolean;
}) {
  const clase = 'w-full px-3 py-2.5 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-brand-500 outline-hidden';
  return (
    <div>
      <div className="flex justify-between mb-1">
        <label htmlFor={id} className="block text-xs font-medium text-gray-600">{etiqueta}</label>
        {largo && <span className="text-xs text-gray-400 tabular-nums">{valor.length}/{max}</span>}
      </div>
      {largo
        ? <textarea id={id} value={valor} maxLength={max} rows={4} placeholder={placeholder} onChange={(e) => onCambio(e.target.value)} className={clase} />
        : <input id={id} value={valor} maxLength={max} placeholder={placeholder} onChange={(e) => onCambio(e.target.value)} className={clase} />}
    </div>
  );
}

function ElegirArchivo({ etiqueta, multiple, cargando, onElegir, children }: {
  etiqueta: string; multiple?: boolean; cargando: boolean; onElegir(f: FileList | null): void; children: ReactNode;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <label className={`block cursor-pointer ${cargando ? 'opacity-60 pointer-events-none' : ''}`}>
      <span className="sr-only">{etiqueta}</span>
      <input
        ref={ref}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple={multiple}
        className="sr-only"
        onChange={(e) => {
          onElegir(e.target.files);
          if (ref.current) ref.current.value = '';
        }}
      />
      {children}
    </label>
  );
}

function CampoImagen({ etiqueta, ayuda, url, activo, cargando, onElegir, onQuitar, ancha }: {
  etiqueta: string; ayuda: string; url: string | null; activo: boolean; cargando: boolean;
  onElegir(f: FileList | null): void; onQuitar(): void; ancha?: boolean;
}) {
  return (
    <div>
      <p className="block text-xs font-medium text-gray-600 mb-1">{etiqueta}</p>
      <div className={`relative ${ancha ? 'aspect-video' : 'aspect-square max-w-40'} rounded-lg overflow-hidden bg-gray-100 border border-gray-200`}>
        {url && <img src={url} alt={etiqueta} className={`w-full h-full ${ancha ? 'object-cover' : 'object-contain bg-white'}`} />}
        {activo && (
          <ElegirArchivo etiqueta={url ? `Cambiar ${etiqueta.toLowerCase()}` : `Subir ${etiqueta.toLowerCase()}`} cargando={cargando} onElegir={onElegir}>
            <span className={`absolute inset-0 flex items-center justify-center gap-1.5 text-xs font-semibold ${url ? 'opacity-0 hover:opacity-100 bg-black/50 text-white' : 'text-gray-500'} transition`}>
              <ImagePlus size={16} aria-hidden="true" /> {cargando ? 'Subiendo…' : url ? 'Cambiar' : 'Subir'}
            </span>
          </ElegirArchivo>
        )}
      </div>
      <div className="flex items-center justify-between mt-1">
        <p className="text-xs text-gray-500">{ayuda}</p>
        {url && activo && (
          <button type="button" onClick={onQuitar} className="text-xs text-red-700 hover:text-red-800 font-semibold">Quitar</button>
        )}
      </div>
    </div>
  );
}
