/**
 * Estilo «Lujo» de la página del lavadero: negro profundo, un solo color de
 * acento (dorado si el lavadero no eligió otro), títulos en serif con mucho
 * espacio entre letras, portada a pantalla completa (video o foto) y poco por
 * pantalla. Lo que muestra sale de Qlarity: servicios con foto, antes y
 * después, cifras reales de turnos entregados, opiniones que el cliente
 * autorizó publicar, horario y reservas.
 *
 * Los colores son fijos, no siguen el modo claro/oscuro del teléfono: son la
 * identidad de la página. Se adapta al ancho de su contenedor (container
 * queries), así la vista previa del editor se ve como un celular.
 *
 * Va en su propio archivo (y con sus tipografías) para que sólo lo descargue
 * quien abra una página de este estilo. Ver PaginaLavadero.tsx.
 */
import '@fontsource/cormorant-garamond/latin-500.css';
import '@fontsource/cormorant-garamond/latin-600.css';
import '@fontsource/cormorant-garamond/latin-400-italic.css';
import '@fontsource/bebas-neue/latin-400.css';
import '@fontsource-variable/outfit/wght.css';
import { ChevronDown, Clock, MapPin, MessageCircle, Phone, Star } from 'lucide-react';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { formatCOP } from '../lib/format';
import { COLOR_POR_DEFECTO, diasAbiertos, duracion, hora12, soloDigitos, textoAhora, textoSobre, type Props } from './PaginaLavadero';

/** El latón de Qlarity, si el lavadero no eligió color: el mismo de la paleta del editor. */
export const DORADO = COLOR_POR_DEFECTO;

const FONDO = '#0a0a0a';
const FONDO_2 = '#111111';
const BORDE = '#262626';
const TEXTO = '#f5f2ec';
const SUAVE = '#a8a29e';

const SERIF: CSSProperties = { fontFamily: "'Cormorant Garamond', Georgia, serif" };
/** Cormorant trae cifras de estilo antiguo (un 11 parece «II»): para números, alineadas. */
const CIFRAS: CSSProperties = { ...SERIF, fontVariantNumeric: 'lining-nums' };
const CONDENSADA: CSSProperties = { fontFamily: "'Bebas Neue', 'Archivo Variable', sans-serif", fontWeight: 400 };
const SANS: CSSProperties = { fontFamily: "'Outfit Variable', 'Archivo Variable', sans-serif" };

const miles = (n: number) => new Intl.NumberFormat('es-CO').format(n);

export default function PaginaLujo({ datos: d, vistaPrevia }: Props) {
  const acento = d.color ?? DORADO;
  const sobreAcento = textoSobre(acento);
  const lugar = [d.direccion, d.ciudad].filter(Boolean).join(', ');
  const mapa = lugar ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${d.nombre}, ${lugar}`)}` : null;
  const whatsapp = d.telefono ? `https://wa.me/${soloDigitos(d.telefono)}?text=${encodeURIComponent(`Hola ${d.nombre}, `)}` : null;
  const externo = vistaPrevia
    ? { onClick: (e: { preventDefault(): void }) => e.preventDefault() }
    : { target: '_blank', rel: 'noopener' };
  const lavados = d.servicios.filter((s) => !s.adicional);
  const adicionales = d.servicios.filter((s) => s.adicional);
  const anios = d.fundado ? new Date().getFullYear() - d.fundado : 0;

  const cifras = [
    d.cifras.atendidos ? { valor: `+${miles(d.cifras.atendidos)}`, texto: 'Vehículos atendidos' } : null,
    anios >= 1 ? { valor: String(anios), texto: anios === 1 ? 'Año de experiencia' : 'Años de experiencia' } : null,
    lavados.length ? { valor: String(lavados.length), texto: lavados.length === 1 ? 'Servicio' : 'Servicios' } : null,
    d.calificacion ? { valor: d.calificacion.promedio.toFixed(1).replace('.', ','), texto: 'Calificación de clientes' } : null,
  ].filter((c): c is { valor: string; texto: string } => c !== null);

  const reservar = (texto: string, clase = '') =>
    !d.recibeReservas ? null : vistaPrevia ? (
      <span className={`inline-flex items-center justify-center gap-3 px-8 py-4 text-xs font-semibold uppercase tracking-[0.25em] ${clase}`} style={{ backgroundColor: acento, color: sobreAcento, ...SANS }}>
        {texto} <span aria-hidden="true">→</span>
      </span>
    ) : (
      <Link
        to={`/reservar/${d.slug}`}
        className={`inline-flex items-center justify-center gap-3 px-8 py-4 text-xs font-semibold uppercase tracking-[0.25em] transition hover:brightness-110 ${clase}`}
        style={{ backgroundColor: acento, color: sobreAcento, ...SANS }}
      >
        {texto} <span aria-hidden="true">→</span>
      </Link>
    );

  return (
    <div className="@container relative" style={{ backgroundColor: FONDO, color: TEXTO, ...SANS }}>
      {/* ── Portada ─────────────────────────────────────────────────────── */}
      <header className="relative min-h-[36rem] @3xl:min-h-[44rem] flex flex-col overflow-hidden">
        {d.video ? (
          <video
            className="absolute inset-0 w-full h-full object-cover"
            src={d.video}
            poster={d.portada ?? undefined}
            autoPlay
            muted
            loop
            playsInline
            preload="metadata"
            aria-hidden="true"
          />
        ) : d.portada ? (
          <div aria-hidden="true" className="absolute inset-0 bg-cover bg-center lujo-acercar" style={{ backgroundImage: `url("${d.portada}")` }} />
        ) : (
          <div aria-hidden="true" className="absolute inset-0" style={{ background: `radial-gradient(ellipse at 50% 30%, ${acento}33, transparent 60%), ${FONDO}` }} />
        )}
        <div aria-hidden="true" className="absolute inset-0" style={{ background: 'linear-gradient(to bottom, rgba(0,0,0,.55), rgba(0,0,0,.35) 40%, rgba(10,10,10,.95))' }} />

        <nav className="relative z-10 flex items-center justify-between gap-4 px-5 @3xl:px-12 py-5">
          {d.logo
            ? <img src={d.logo} alt={d.nombre} className="h-10 @3xl:h-12 w-auto max-w-40 object-contain" />
            : <span className="text-lg tracking-[0.2em] uppercase" style={SERIF}>{d.nombre}</span>}
          <div className="flex items-center gap-7 text-[0.7rem] uppercase tracking-[0.28em]" style={{ color: TEXTO }}>
            <a href="#servicios" className="hidden @3xl:inline hover:opacity-70" onClick={vistaPrevia ? (e) => e.preventDefault() : undefined}>Servicios</a>
            {(d.antesDespues.length > 0 || d.fotos.length > 0) && (
              <a href="#trabajo" className="hidden @3xl:inline hover:opacity-70" onClick={vistaPrevia ? (e) => e.preventDefault() : undefined}>Trabajos</a>
            )}
            <a href="#ubicacion" className="hidden @3xl:inline hover:opacity-70" onClick={vistaPrevia ? (e) => e.preventDefault() : undefined}>Ubicación</a>
            {d.recibeReservas && (
              vistaPrevia
                ? <span className="px-4 py-2 border" style={{ borderColor: acento, color: acento }}>Reservar</span>
                : <Link to={`/reservar/${d.slug}`} className="px-4 py-2 border transition hover:brightness-125" style={{ borderColor: acento, color: acento }}>Reservar</Link>
            )}
          </div>
        </nav>

        <div className="relative z-10 flex-1 flex flex-col items-center justify-center text-center px-6 pb-16">
          <p className="text-[0.7rem] @3xl:text-xs uppercase tracking-[0.4em] mb-5" style={{ color: acento }}>{d.nombre}</p>
          <h1 className="uppercase leading-[0.95] text-5xl @md:text-6xl @3xl:text-8xl tracking-[0.04em] max-w-4xl" style={CONDENSADA}>
            {d.eslogan ?? d.nombre}
          </h1>
          <span aria-hidden="true" className="block w-14 h-px my-7" style={{ backgroundColor: acento }} />
          <p className="text-[0.7rem] @3xl:text-xs uppercase tracking-[0.3em] max-w-xl" style={{ color: SUAVE }}>
            {[d.ahora.abierto ? 'Abierto ahora' : null, lugar || null].filter(Boolean).join(' · ') || textoAhora(d.ahora)}
          </p>
          <div className="mt-9">{reservar('Reservar turno')}</div>
        </div>
      </header>

      {/* ── Cifras ──────────────────────────────────────────────────────── */}
      {cifras.length >= 2 && (
        <section aria-label="En cifras" className="border-y" style={{ borderColor: BORDE }}>
          <dl className={`grid grid-cols-2 ${({ 2: '@3xl:grid-cols-2', 3: '@3xl:grid-cols-3', 4: '@3xl:grid-cols-4' } as Record<number, string>)[cifras.length]} max-w-5xl mx-auto`}>
            {cifras.map((c) => (
              <div key={c.texto} className="text-center py-10 px-4">
                <dt className="sr-only">{c.texto}</dt>
                <dd className="text-5xl @3xl:text-6xl" style={{ ...CIFRAS, color: acento }}>{c.valor}</dd>
                <dd aria-hidden="true" className="mt-2 text-[0.65rem] uppercase tracking-[0.3em]" style={{ color: SUAVE }}>{c.texto}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {/* ── Servicios ───────────────────────────────────────────────────── */}
      {lavados.length > 0 && (
        <Seccion id="servicios" titulo="Servicios" subtitulo="El cuidado que tu vehículo merece" acento={acento}>
          <ul className="grid grid-cols-1 @4xl:grid-cols-2 gap-5">
            {lavados.map((s) => (
              <li key={s.nombre} className="flex flex-col @md:flex-row border" style={{ borderColor: BORDE, backgroundColor: FONDO_2 }}>
                <div className="@md:w-2/5 aspect-[4/3] @md:aspect-auto shrink-0 overflow-hidden" style={{ backgroundColor: '#1a1a1a' }}>
                  {s.foto
                    ? <img src={s.foto} alt={s.nombre} loading="lazy" className="w-full h-full object-cover" />
                    : <div aria-hidden="true" className="w-full h-full min-h-40 flex items-center justify-center text-6xl" style={{ ...SERIF, color: `${acento}66`, background: `linear-gradient(135deg, #1a1a1a, ${FONDO})` }}>{s.nombre.charAt(0)}</div>}
                </div>
                <div className="flex-1 p-6 flex flex-col">
                  <h3 className="text-2xl @3xl:text-[1.7rem] leading-tight" style={{ ...SERIF, color: acento }}>{s.nombre}</h3>
                  {s.descripcion && <p className="mt-2 text-sm leading-relaxed" style={{ color: SUAVE }}>{s.descripcion}</p>}
                  <p className="mt-4 text-xs uppercase tracking-[0.2em]" style={{ color: SUAVE }}>
                    Desde <span className="text-base tracking-normal font-medium" style={{ color: TEXTO }}>{formatCOP(s.desde)}</span>
                    {duracion(s.minutos) && <> · {duracion(s.minutos)}</>}
                  </p>
                  <div className="mt-auto pt-5">{reservar('Reservar', 'px-5 py-3')}</div>
                </div>
              </li>
            ))}
          </ul>
          {adicionales.length > 0 && (
            <div className="mt-10 text-center">
              <p className="text-[0.65rem] uppercase tracking-[0.35em] mb-4" style={{ color: acento }}>Adicionales</p>
              <ul className="flex flex-wrap justify-center gap-3">
                {adicionales.map((a) => (
                  <li key={a.nombre} className="px-5 py-3 border text-sm" style={{ borderColor: BORDE }}>
                    {a.nombre} <span style={{ color: SUAVE }}>· desde {formatCOP(a.desde)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="mt-8 text-center text-xs" style={{ color: SUAVE }}>El precio final depende del tipo de vehículo.</p>
        </Seccion>
      )}

      {/* ── Antes y después, y fotos ────────────────────────────────────── */}
      {(d.antesDespues.length > 0 || d.fotos.length > 0) && (
        <Seccion id="trabajo" titulo="El resultado" subtitulo="Así queda tu carro" acento={acento} fondo={FONDO_2}>
          {d.antesDespues.length > 0 && (
            <div className="grid grid-cols-1 gap-8 max-w-3xl mx-auto">
              {d.antesDespues.map((p, i) => p.antes && p.despues && (
                <AntesDespues key={p.antes} antes={p.antes} despues={p.despues} acento={acento} numero={i + 1} />
              ))}
            </div>
          )}
          {d.fotos.length > 0 && (
            <ul className={`grid grid-cols-2 @3xl:grid-cols-3 gap-2 ${d.antesDespues.length ? 'mt-12' : ''}`}>
              {d.fotos.map((f, i) => (
                <li key={f.ruta} className={i === 0 && d.fotos.length >= 3 ? 'col-span-2 row-span-2' : ''}>
                  <a href={f.url ?? '#'} {...externo} className="block w-full h-full aspect-square overflow-hidden" style={{ backgroundColor: '#1a1a1a' }}>
                    <img src={f.url ?? ''} alt={`Trabajo ${i + 1} de ${d.nombre}`} loading="lazy" className="w-full h-full object-cover transition duration-700 hover:scale-105" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Seccion>
      )}

      {/* ── Sobre nosotros ──────────────────────────────────────────────── */}
      {d.sobre && (
        <Seccion titulo="Quiénes somos" subtitulo={d.fundado ? `Desde ${d.fundado}` : undefined} acento={acento}>
          <p className="max-w-3xl mx-auto text-center text-xl @3xl:text-2xl leading-relaxed whitespace-pre-line italic" style={{ ...SERIF, fontWeight: 400 }}>
            {d.sobre}
          </p>
        </Seccion>
      )}

      {/* ── Opiniones ───────────────────────────────────────────────────── */}
      {d.opiniones.length > 0 && (
        <Seccion titulo="Lo que dicen nuestros clientes" subtitulo={d.calificacion ? `${d.calificacion.promedio.toFixed(1).replace('.', ',')} de 5 · ${d.calificacion.total} opiniones` : undefined} acento={acento} fondo={FONDO_2}>
          <ul className="grid grid-cols-1 @3xl:grid-cols-3 gap-5">
            {d.opiniones.map((o, i) => (
              <li key={i} className="border p-7 flex flex-col" style={{ borderColor: BORDE, backgroundColor: FONDO }}>
                <p className="flex gap-1" aria-label={`${o.estrellas} de 5 estrellas`}>
                  {Array.from({ length: 5 }, (_, k) => (
                    <Star key={k} aria-hidden="true" size={14} style={{ color: acento, fill: k < o.estrellas ? acento : 'transparent' }} />
                  ))}
                </p>
                <blockquote className="mt-4 text-lg leading-snug italic flex-1" style={{ ...SERIF, fontWeight: 400 }}>
                  “{o.comentario}”
                </blockquote>
                <p className="mt-5 text-sm" style={SERIF}>
                  {o.nombre ?? 'Cliente'}
                  {o.carro && <span className="block text-xs mt-0.5" style={{ ...SANS, color: acento }}>{o.carro}</span>}
                </p>
              </li>
            ))}
          </ul>
        </Seccion>
      )}

      {/* ── Ubicación y horario ─────────────────────────────────────────── */}
      <Seccion id="ubicacion" titulo="Visítanos" subtitulo={d.ciudad ?? undefined} acento={acento}>
        <ul className="max-w-3xl mx-auto grid grid-cols-1 @3xl:grid-cols-3 gap-6 text-center">
          <Dato icono={<Clock size={20} aria-hidden="true" />} acento={acento} titulo="Horario">
            {diasAbiertos(d.horario.diasCerrados)}<br />{hora12(d.horario.apertura)} – {hora12(d.horario.cierre)}
            <span className="block mt-1 text-xs" style={{ color: SUAVE }}>{textoAhora(d.ahora)}</span>
          </Dato>
          {lugar && (
            <Dato icono={<MapPin size={20} aria-hidden="true" />} acento={acento} titulo="Dirección">
              {mapa ? <a href={mapa} {...externo} className="underline underline-offset-4 decoration-1" style={{ textDecorationColor: acento }}>{lugar}</a> : lugar}
            </Dato>
          )}
          {d.telefono && (
            <Dato icono={<Phone size={20} aria-hidden="true" />} acento={acento} titulo="Teléfono">
              <a href={vistaPrevia ? undefined : `tel:${d.telefono}`}>{d.telefono}</a>
              {d.instagram && (
                <>
                  <br />
                  <a href={`https://www.instagram.com/${d.instagram}/`} {...externo} style={{ color: acento }}>@{d.instagram}</a>
                </>
              )}
            </Dato>
          )}
        </ul>
        {mapa && (
          <p className="text-center mt-10">
            <a href={mapa} {...externo} className="inline-flex items-center gap-2 px-6 py-3 border text-xs uppercase tracking-[0.25em] transition hover:brightness-125" style={{ borderColor: acento, color: acento }}>
              <MapPin size={14} aria-hidden="true" /> Cómo llegar
            </a>
          </p>
        )}
      </Seccion>

      {/* ── Preguntas frecuentes ────────────────────────────────────────── */}
      {d.faq.length > 0 && (
        <Seccion titulo="Preguntas frecuentes" acento={acento} fondo={FONDO_2}>
          <div className="max-w-2xl mx-auto space-y-3">
            {d.faq.map((f) => (
              <details key={f.pregunta} className="group border px-5 py-4" style={{ borderColor: BORDE, backgroundColor: FONDO }}>
                <summary className="flex items-center justify-between gap-4 cursor-pointer list-none text-lg [&::-webkit-details-marker]:hidden" style={SERIF}>
                  {f.pregunta}
                  <ChevronDown aria-hidden="true" size={18} className="shrink-0 transition group-open:rotate-180" style={{ color: acento }} />
                </summary>
                <p className="mt-3 text-sm leading-relaxed whitespace-pre-line" style={{ color: SUAVE }}>{f.respuesta}</p>
              </details>
            ))}
          </div>
        </Seccion>
      )}

      {/* ── Cierre ──────────────────────────────────────────────────────── */}
      <section className="text-center px-6 py-24 border-t" style={{ borderColor: BORDE, background: `radial-gradient(ellipse at 50% 100%, ${acento}1f, transparent 65%)` }}>
        <h2 className="uppercase text-3xl @3xl:text-5xl tracking-[0.12em] leading-tight max-w-3xl mx-auto" style={{ ...SERIF, fontWeight: 600 }}>
          Tu próximo turno te está esperando
        </h2>
        <p className="mt-5 text-[0.7rem] uppercase tracking-[0.3em]" style={{ color: acento }}>
          {[lugar || null, `${diasAbiertos(d.horario.diasCerrados)} · ${hora12(d.horario.apertura)} – ${hora12(d.horario.cierre)}`].filter(Boolean).join(' · ')}
        </p>
        <div className="mt-9 flex flex-wrap justify-center gap-3">
          {reservar('Reservar turno')}
          {whatsapp && (
            <a href={whatsapp} {...externo} className="inline-flex items-center gap-2 px-8 py-4 border text-xs font-semibold uppercase tracking-[0.25em]" style={{ borderColor: BORDE, color: TEXTO }}>
              <MessageCircle size={14} aria-hidden="true" /> WhatsApp
            </a>
          )}
        </div>
      </section>

      <footer className="px-6 py-8 border-t flex flex-wrap items-center justify-between gap-3 text-xs" style={{ borderColor: BORDE, color: SUAVE }}>
        <span style={SERIF} className="text-sm tracking-[0.15em] uppercase">{d.nombre}</span>
        <span className="flex gap-5">
          <Link to={`/privacidad/${d.slug}`} onClick={vistaPrevia ? (e) => e.preventDefault() : undefined} className="hover:opacity-70">Tratamiento de datos</Link>
          <span>Hecho con Qlarity</span>
        </span>
      </footer>

      {/* WhatsApp flotante (no en la vista previa: se saldría del recuadro). */}
      {whatsapp && !vistaPrevia && (
        <a
          href={whatsapp}
          target="_blank"
          rel="noopener"
          aria-label={`Escribirle a ${d.nombre} por WhatsApp`}
          className="fixed bottom-5 right-5 z-20 w-14 h-14 rounded-full flex items-center justify-center shadow-lg transition hover:scale-105"
          style={{ backgroundColor: '#25D366', color: '#ffffff' }}
        >
          <MessageCircle size={26} aria-hidden="true" />
        </a>
      )}
    </div>
  );
}

function Seccion({ id, titulo, subtitulo, acento, fondo, children }: {
  id?: string; titulo: string; subtitulo?: string; acento: string; fondo?: string; children: ReactNode;
}) {
  return (
    <section id={id} className="px-5 @3xl:px-12 py-20 @3xl:py-28" style={fondo ? { backgroundColor: fondo } : undefined}>
      <div className="max-w-6xl mx-auto">
        <div className="text-center mb-12 @3xl:mb-16">
          <h2 className="uppercase text-3xl @3xl:text-5xl tracking-[0.12em]" style={{ ...SERIF, fontWeight: 600 }}>{titulo}</h2>
          <span aria-hidden="true" className="block w-14 h-px mx-auto my-5" style={{ backgroundColor: acento }} />
          {subtitulo && <p className="text-xs @3xl:text-sm tracking-[0.25em]" style={{ color: acento }}>{subtitulo}</p>}
        </div>
        {children}
      </div>
    </section>
  );
}

function Dato({ icono, titulo, acento, children }: { icono: ReactNode; titulo: string; acento: string; children: ReactNode }) {
  return (
    <li className="flex flex-col items-center gap-3">
      <span style={{ color: acento }}>{icono}</span>
      <p className="text-[0.65rem] uppercase tracking-[0.3em]" style={{ color: acento }}>{titulo}</p>
      <p className="text-sm leading-relaxed">{children}</p>
    </li>
  );
}

/** Comparador: se arrastra la línea (o se usan las flechas del teclado) para ver el antes y el después. */
function AntesDespues({ antes, despues, acento, numero }: { antes: string; despues: string; acento: string; numero: number }) {
  const [pos, setPos] = useState(50);
  return (
    <figure className="relative aspect-[4/3] overflow-hidden select-none border" style={{ borderColor: BORDE }}>
      <img src={despues} alt={`Después, trabajo ${numero}`} className="absolute inset-0 w-full h-full object-cover" draggable={false} />
      <img
        src={antes}
        alt={`Antes, trabajo ${numero}`}
        className="absolute inset-0 w-full h-full object-cover"
        style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
        draggable={false}
      />
      <div aria-hidden="true" className="absolute inset-y-0 w-px pointer-events-none" style={{ left: `${pos}%`, backgroundColor: acento }}>
        <span className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-10 h-10 rounded-full border flex items-center justify-center text-xs" style={{ borderColor: acento, backgroundColor: 'rgba(10,10,10,.75)', color: acento }}>
          ‹ ›
        </span>
      </div>
      <span className="absolute left-3 bottom-3 px-2 py-1 text-[0.6rem] uppercase tracking-[0.2em] pointer-events-none" style={{ backgroundColor: 'rgba(10,10,10,.75)', color: TEXTO }}>Antes</span>
      <span className="absolute right-3 bottom-3 px-2 py-1 text-[0.6rem] uppercase tracking-[0.2em] pointer-events-none" style={{ backgroundColor: 'rgba(10,10,10,.75)', color: acento }}>Después</span>
      <input
        type="range"
        min={0}
        max={100}
        value={pos}
        onChange={(e) => setPos(Number(e.target.value))}
        aria-label={`Comparar antes y después, trabajo ${numero}`}
        className="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize"
      />
    </figure>
  );
}
