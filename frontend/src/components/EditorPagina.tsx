/**
 * Configuración › Mi página: el dueño personaliza la página pública de su
 * lavadero y la ve cambiar en vivo al lado. Lo demás (servicios, precios,
 * horario, dirección) sale de lo que ya tiene en Qlarity.
 *
 * Las imágenes se guardan apenas se suben; los textos y el color, con
 * «Guardar cambios». Backend: modules/pagina/pagina.ts.
 */
import { Copy, ExternalLink, Film, ImagePlus, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from '../lib/api';
import { achicarImagen } from '../lib/imagenes';
import { useToast } from './ui';
import PaginaLavadero, { COLOR_POR_DEFECTO, type DatosPagina } from './PaginaLavadero';

type Estilo = 'clasico' | 'lujo';
interface Archivo { ruta: string; url: string }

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
  estilo: Estilo;
  fundado: number | null;
  faq: { pregunta: string; respuesta: string }[];
  video: string | null;
  antesDespues: { antes: Archivo | null; despues: Archivo | null }[];
  servicios: { id: string; nombre: string; adicional: boolean; foto: string | null }[];
}

interface Form {
  estilo: Estilo;
  color: string;
  eslogan: string;
  sobre: string;
  instagram: string;
  fundado: string;
  faq: { pregunta: string; respuesta: string }[];
}

/** El latón: color por defecto de los dos estilos. */
const DORADO = COLOR_POR_DEFECTO;
const MAX_PARES = 3;
const MAX_PREGUNTAS = 6;
const MAX_MB_VIDEO = 15;

function formDe(c: Config): Form {
  return {
    estilo: c.estilo,
    color: c.color ?? COLOR_POR_DEFECTO,
    eslogan: c.eslogan ?? '',
    sobre: c.sobre ?? '',
    instagram: c.instagram ? `@${c.instagram}` : '',
    fundado: c.fundado ? String(c.fundado) : '',
    faq: c.faq,
  };
}

const MAX_FOTOS = 8;
const COLORES = ['#C8A766', '#1A73E8', '#0F9D58', '#D93025', '#7B1FA2', '#00838F', '#E5E4E2', '#202124'];

const mensaje = (e: unknown, def: string) => (e instanceof ApiError ? e.message : (e as Error).message) || def;

export default function EditorPagina() {
  const toast = useToast();
  const [cfg, setCfg] = useState<Config | null>(null);
  const [base, setBase] = useState<DatosPagina | null>(null);
  const [form, setForm] = useState<Form>({ estilo: 'clasico', color: COLOR_POR_DEFECTO, eslogan: '', sobre: '', instagram: '', fundado: '', faq: [] });
  const [guardando, setGuardando] = useState(false);
  const [subiendo, setSubiendo] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    const c = await api<Config>('/tenants/me/pagina');
    setCfg(c);
    setForm(formDe(c));
    setBase(await api<DatosPagina>(`/publico/lavaderos/${c.slug}/pagina`));
  }, []);
  useEffect(() => {
    cargar().catch((e) => toast.error(mensaje(e, 'No se pudo cargar tu página')));
  }, [cargar, toast]);

  // La vista previa: lo guardado, con lo que se está escribiendo encima.
  const vista = useMemo<DatosPagina | null>(() => {
    if (!base || !cfg) return null;
    const fotoDe = new Map(cfg.servicios.map((s) => [s.nombre, s.foto]));
    const anio = Number(form.fundado);
    return {
      ...base,
      estilo: form.estilo,
      color: form.color,
      eslogan: form.eslogan.trim() || null,
      sobre: form.sobre.trim() || null,
      instagram: form.instagram.trim().replace(/^@/, '') || null,
      fundado: anio >= 1950 && anio <= new Date().getFullYear() ? anio : null,
      faq: form.faq.filter((f) => f.pregunta.trim() && f.respuesta.trim()),
      logo: cfg.logo,
      portada: cfg.portada,
      video: cfg.video,
      fotos: cfg.fotos,
      antesDespues: cfg.antesDespues
        .filter((p) => p.antes && p.despues)
        .map((p) => ({ antes: p.antes!.url, despues: p.despues!.url })),
      servicios: base.servicios.map((s) => ({ ...s, foto: fotoDe.get(s.nombre) ?? null })),
    };
  }, [base, cfg, form]);

  if (!cfg || !vista) return <div className="bg-white rounded-xl p-8 h-48 animate-pulse" />;

  const url = `${window.location.origin}/${cfg.direccionCorta ? cfg.slug : `reservar/${cfg.slug}`}`;
  const guardado = formDe(cfg);
  const cambiado =
    form.estilo !== guardado.estilo || form.color !== guardado.color || form.eslogan !== guardado.eslogan ||
    form.sobre !== guardado.sobre || form.instagram.replace(/^@/, '') !== guardado.instagram.replace(/^@/, '') ||
    form.fundado !== guardado.fundado || JSON.stringify(form.faq) !== JSON.stringify(guardado.faq);
  const lujo = form.estilo === 'lujo';
  const recargar = async () => setCfg(await api<Config>('/tenants/me/pagina'));

  const guardar = async () => {
    setGuardando(true);
    try {
      const c = await api<Config>('/tenants/me/pagina', {
        method: 'PATCH',
        body: {
          estilo: form.estilo,
          color: form.color,
          eslogan: form.eslogan,
          sobre: form.sobre,
          instagram: form.instagram,
          fundado: form.fundado ? Number(form.fundado) : null,
          faq: form.faq.filter((f) => f.pregunta.trim() || f.respuesta.trim()),
        },
      });
      setCfg(c);
      setForm(formDe(c));
      toast.success('Página actualizada');
    } catch (e) {
      toast.error(mensaje(e, 'No se pudo guardar'));
    } finally {
      setGuardando(false);
    }
  };

  /**
   * Sube lo elegido. Las imágenes se achican y re-codifican en el navegador
   * (sin metadatos); el video va tal cual, con su tope de tamaño.
   * `extra` completa la dirección: `&servicio=<id>` o `&par=<ruta>`.
   */
  const subir = async (tipo: 'logo' | 'portada' | 'foto' | 'video' | 'servicio' | 'antes' | 'despues', archivos: FileList | null, extra = '', clave: string = tipo) => {
    if (!archivos?.length) return;
    setSubiendo(clave);
    try {
      const lista = tipo === 'foto' ? Array.from(archivos).slice(0, MAX_FOTOS - cfg.fotos.length) : [archivos[0]];
      for (const archivo of lista) {
        let cuerpo: Blob;
        if (tipo === 'video') {
          if (archivo.size > MAX_MB_VIDEO * 1_000_000) {
            throw new Error(`El video pesa ${(archivo.size / 1_000_000).toFixed(0)} MB; el máximo es ${MAX_MB_VIDEO} MB. Recórtalo a unos 10-20 segundos.`);
          }
          cuerpo = archivo;
        } else {
          cuerpo = tipo === 'logo' ? await achicarImagen(archivo, 512, 'image/png') : await achicarImagen(archivo, 1600, 'image/jpeg');
        }
        await api(`/tenants/me/pagina/imagen?tipo=${tipo}${extra}`, { method: 'POST', body: cuerpo });
      }
      await recargar();
    } catch (e) {
      toast.error(mensaje(e, 'No se pudo subir'));
    } finally {
      setSubiendo(null);
    }
  };

  /** `consulta`: `&ruta=<ruta>` (una foto, o el par cuyo «antes» es esa) o `&servicio=<id>`. */
  const quitar = async (tipo: 'logo' | 'portada' | 'foto' | 'video' | 'servicio' | 'antes', consulta = '') => {
    try {
      await api(`/tenants/me/pagina/imagen?tipo=${tipo}${consulta}`, { method: 'DELETE' });
      await recargar();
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

        <Tarjeta titulo="Estilo">
          <div role="radiogroup" aria-label="Estilo de la página" className="grid grid-cols-2 gap-3">
            {([
              ['clasico', 'Clásico', 'Claro u oscuro según el teléfono, sencillo y directo.', '#F5F3EE', '#202124'],
              ['lujo', 'Lujo', 'Negro y dorado, portada a pantalla completa, para lavaderos premium.', '#0A0A0A', DORADO],
            ] as const).map(([valor, nombre, descripcion, fondo, tinta]) => (
              <button
                key={valor}
                type="button"
                role="radio"
                aria-checked={form.estilo === valor}
                onClick={() => setForm((f) => ({
                  ...f,
                  estilo: valor,
                }))}
                className={`text-left rounded-lg border-2 p-3 transition ${form.estilo === valor ? 'border-brand-600' : 'border-gray-200 hover:border-gray-300'}`}
              >
                <span aria-hidden="true" className="flex items-center justify-center h-14 rounded-md mb-2 text-lg tracking-[0.2em] uppercase" style={{ backgroundColor: fondo, color: tinta, fontFamily: valor === 'lujo' ? "Georgia, serif" : undefined }}>
                  Aa
                </span>
                <span className="block text-sm font-semibold text-gray-900">{nombre}</span>
                <span className="block text-xs text-gray-500 mt-0.5">{descripcion}</span>
              </button>
            ))}
          </div>
          {cambiado && <p className="text-xs text-gray-500">El cambio de estilo se guarda con «Guardar cambios», más abajo.</p>}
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
          {lujo && (
            <Campo
              etiqueta="Año en que abrieron"
              id="pg-fundado"
              max={4}
              valor={form.fundado}
              onCambio={(v) => setForm((f) => ({ ...f, fundado: v.replace(/\D/g, '').slice(0, 4) }))}
              placeholder="2018"
            />
          )}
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
                  onClick={() => void quitar('foto', `&ruta=${encodeURIComponent(f.ruta)}`)}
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

        {lujo && (
          <>
            <Tarjeta titulo="Video de portada">
              <p className="text-xs text-gray-500">
                Opcional. Se reproduce sin sonido detrás del nombre de tu lavadero: 10 a 20 segundos de tu equipo
                trabajando (espuma, brillo, detalles). MP4, máximo {MAX_MB_VIDEO} MB. Si no hay video, se usa la foto de portada.
              </p>
              {cfg.video ? (
                <div className="space-y-2">
                  <video src={cfg.video} muted loop playsInline autoPlay className="w-full aspect-video object-cover rounded-lg bg-black" aria-label="Video de portada" />
                  <button type="button" onClick={() => void quitar('video')} className="text-xs text-red-700 hover:text-red-800 font-semibold">Quitar video</button>
                </div>
              ) : cfg.imagenesActivas && (
                <ElegirArchivo etiqueta="Subir video de portada" cargando={subiendo === 'video'} onElegir={(f) => void subir('video', f)} aceptar="video/mp4,video/webm">
                  <span className="flex items-center justify-center gap-2 py-6 rounded-lg border-2 border-dashed border-gray-200 text-sm text-gray-600 hover:border-gray-300">
                    <Film size={18} aria-hidden="true" /> {subiendo === 'video' ? 'Subiendo…' : 'Subir video'}
                  </span>
                </ElegirArchivo>
              )}
            </Tarjeta>

            <Tarjeta titulo="Foto de cada servicio">
              <p className="text-xs text-gray-500">Una foto por servicio, para sus tarjetas. Los servicios se editan en la pestaña Servicios.</p>
              <ul className="space-y-2">
                {cfg.servicios.filter((sv) => !sv.adicional).map((sv) => (
                  <li key={sv.id} className="flex items-center gap-3">
                    <ElegirArchivo
                      etiqueta={`Foto de ${sv.nombre}`}
                      cargando={subiendo === `servicio-${sv.id}`}
                      onElegir={(f) => void subir('servicio', f, `&servicio=${sv.id}`, `servicio-${sv.id}`)}
                      activo={cfg.imagenesActivas}
                    >
                      <span className="relative block w-16 h-16 rounded-md overflow-hidden bg-gray-100 border border-gray-200 shrink-0">
                        {sv.foto
                          ? <img src={sv.foto} alt="" className="w-full h-full object-cover" />
                          : <span className="absolute inset-0 flex items-center justify-center text-gray-400"><ImagePlus size={18} aria-hidden="true" /></span>}
                      </span>
                    </ElegirArchivo>
                    <span className="flex-1 text-sm text-gray-900">{sv.nombre}</span>
                    {subiendo === `servicio-${sv.id}` && <span className="text-xs text-gray-500">Subiendo…</span>}
                    {sv.foto && (
                      <button type="button" onClick={() => void quitar('servicio', `&servicio=${sv.id}`)} aria-label={`Quitar la foto de ${sv.nombre}`} className="p-1.5 text-gray-500 hover:text-red-700">
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </Tarjeta>

            <Tarjeta titulo={`Antes y después (${cfg.antesDespues.length} de ${MAX_PARES})`}>
              <p className="text-xs text-gray-500">
                El mismo carro, desde el mismo ángulo, sucio y terminado. En tu página se comparan arrastrando una línea.
              </p>
              <ul className="space-y-3">
                {cfg.antesDespues.map((p, i) => p.antes && (
                  <li key={p.antes.ruta} className="flex items-center gap-3">
                    <img src={p.antes.url} alt={`Antes ${i + 1}`} className="w-20 h-16 object-cover rounded-md" />
                    <span aria-hidden="true" className="text-gray-400">→</span>
                    {p.despues ? (
                      <img src={p.despues.url} alt={`Después ${i + 1}`} className="w-20 h-16 object-cover rounded-md" />
                    ) : (
                      <ElegirArchivo
                        etiqueta={`Subir la foto de después ${i + 1}`}
                        cargando={subiendo === `despues-${i}`}
                        onElegir={(f) => void subir('despues', f, `&par=${encodeURIComponent(p.antes!.ruta)}`, `despues-${i}`)}
                      >
                        <span className="flex items-center justify-center w-20 h-16 rounded-md border-2 border-dashed border-gray-200 text-xs text-gray-500">
                          {subiendo === `despues-${i}` ? '…' : 'Después'}
                        </span>
                      </ElegirArchivo>
                    )}
                    <button type="button" onClick={() => void quitar('antes', `&ruta=${encodeURIComponent(p.antes!.ruta)}`)} aria-label={`Borrar el par ${i + 1}`} className="ml-auto p-1.5 text-gray-500 hover:text-red-700">
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
              {cfg.antesDespues.length < MAX_PARES && cfg.imagenesActivas && (
                <ElegirArchivo etiqueta="Agregar un antes" cargando={subiendo === 'antes'} onElegir={(f) => void subir('antes', f)}>
                  <span className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-gray-200 text-sm font-semibold text-gray-800 hover:bg-gray-100">
                    <Plus size={16} aria-hidden="true" /> {subiendo === 'antes' ? 'Subiendo…' : 'Agregar foto de antes'}
                  </span>
                </ElegirArchivo>
              )}
            </Tarjeta>

            <Tarjeta titulo={`Preguntas frecuentes (${form.faq.length} de ${MAX_PREGUNTAS})`}>
              <p className="text-xs text-gray-500">Lo que más te preguntan: si atienden sin cita, cuánto se demora, si recogen el carro…</p>
              {form.faq.map((f, i) => (
                <div key={i} className="space-y-2 border border-gray-100 rounded-lg p-3">
                  <Campo etiqueta={`Pregunta ${i + 1}`} id={`pg-faq-p-${i}`} max={120} valor={f.pregunta}
                    onCambio={(v) => setForm((x) => ({ ...x, faq: x.faq.map((y, k) => (k === i ? { ...y, pregunta: v } : y)) }))} />
                  <Campo etiqueta={`Respuesta ${i + 1}`} id={`pg-faq-r-${i}`} max={500} valor={f.respuesta} largo
                    onCambio={(v) => setForm((x) => ({ ...x, faq: x.faq.map((y, k) => (k === i ? { ...y, respuesta: v } : y)) }))} />
                  <button type="button" onClick={() => setForm((x) => ({ ...x, faq: x.faq.filter((_, k) => k !== i) }))} className="text-xs text-red-700 hover:text-red-800 font-semibold">
                    Quitar pregunta
                  </button>
                </div>
              ))}
              {form.faq.length < MAX_PREGUNTAS && (
                <button type="button" onClick={() => setForm((x) => ({ ...x, faq: [...x.faq, { pregunta: '', respuesta: '' }] }))} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-gray-200 text-sm font-semibold text-gray-800 hover:bg-gray-100">
                  <Plus size={16} aria-hidden="true" /> Agregar pregunta
                </button>
              )}
              <p className="text-xs text-gray-500">Se guardan con «Guardar cambios».</p>
            </Tarjeta>
          </>
        )}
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

function ElegirArchivo({ etiqueta, multiple, cargando, onElegir, children, aceptar = 'image/jpeg,image/png,image/webp', activo = true }: {
  etiqueta: string; multiple?: boolean; cargando: boolean; onElegir(f: FileList | null): void; children: ReactNode;
  aceptar?: string; activo?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  if (!activo) return <>{children}</>;
  return (
    <label className={`block cursor-pointer ${cargando ? 'opacity-60 pointer-events-none' : ''}`}>
      <span className="sr-only">{etiqueta}</span>
      <input
        ref={ref}
        type="file"
        accept={aceptar}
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
