/**
 * La página pública de un lavadero (`/<slug>`), y su vista previa en
 * Configuración › Mi página: el mismo componente, con los datos que se le den.
 *
 * Se adapta al ancho de su **contenedor** (container queries), no al de la
 * pantalla: así la vista previa, que es angosta, se ve como en un celular.
 *
 * El color del lavadero sólo se usa de fondo (portada sin foto, botón de
 * reservar, detalles); el texto encima se elige negro o blanco según cuál se
 * lea mejor. Nunca como color de texto sobre el fondo de la página, que cambia
 * entre modo claro y oscuro.
 */
import { CalendarCheck, Clock, ExternalLink, MapPin, MessageCircle, Phone, Star } from 'lucide-react';
import { lazy, Suspense, useState, type ReactNode } from 'react';
import VisorFotos from './VisorFotos';
import { Link } from 'react-router-dom';
import { formatCOP } from '../lib/format';

export interface DatosPagina {
  slug: string;
  nombre: string;
  estilo: 'clasico' | 'lujo';
  color: string | null;
  eslogan: string | null;
  sobre: string | null;
  instagram: string | null;
  logo: string | null;
  portada: string | null;
  fotos: { ruta: string; url: string | null }[];
  video: string | null;
  fundado: number | null;
  faq: { pregunta: string; respuesta: string }[];
  antesDespues: { antes: string | null; despues: string | null }[];
  direccion: string | null;
  ciudad: string | null;
  telefono: string | null;
  horario: { apertura: string; cierre: string; diasCerrados: number[] };
  ahora: { abierto: boolean; cierra: string | null; abre: { enDias: number; hora: string } | null };
  servicios: { nombre: string; descripcion: string | null; minutos: number | null; adicional: boolean; desde: number; foto: string | null }[];
  calificacion: { promedio: number; total: number } | null;
  opiniones: { nombre: string | null; carro: string | null; estrellas: number; comentario: string }[];
  cifras: { atendidos: number | null };
  recibeReservas: boolean;
}

/** `+57 300…` → `57300…` para wa.me; un celular colombiano sin indicativo lo recibe. */
export function soloDigitos(telefono: string): string {
  const d = telefono.replace(/\D/g, '');
  return d.length === 10 && d.startsWith('3') ? `57${d}` : d;
}

/** El latón de Qlarity, si el lavadero no eligió color. */
export const COLOR_POR_DEFECTO = '#C8A766';

/** Negro o blanco, el que más contraste tenga sobre `hex` (WCAG). */
export function textoSobre(hex: string): string {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  // Contraste con blanco: 1.05 / (l + 0.05); con negro (#111): (l + 0.05) / 0.0555.
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.0555 ? '#ffffff' : '#111111';
}

export function hora12(h: string): string {
  const [hh, mm] = h.split(':').map(Number);
  return `${hh % 12 === 0 ? 12 : hh % 12}:${String(mm).padStart(2, '0')} ${hh >= 12 ? 'p. m.' : 'a. m.'}`;
}

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const mayuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** `[0]` → «Lunes a sábado»; `[]` → «Todos los días»; `[0, 3]` → «Lunes, martes, jueves, viernes y sábado». */
export function diasAbiertos(cerrados: number[]): string {
  const orden = [1, 2, 3, 4, 5, 6, 0].filter((d) => !cerrados.includes(d));
  if (orden.length === 7) return 'Todos los días';
  if (orden.length === 0) return 'Cerrado';
  const seguidos = orden.every((d, i) => i === 0 || [1, 2, 3, 4, 5, 6, 0].indexOf(d) === [1, 2, 3, 4, 5, 6, 0].indexOf(orden[i - 1]) + 1);
  if (seguidos && orden.length > 2) return `${mayuscula(DIAS[orden[0]])} a ${DIAS[orden[orden.length - 1]]}`;
  const nombres = orden.map((d) => DIAS[d]);
  return mayuscula(nombres.length === 1 ? nombres[0] : `${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]}`);
}

export function textoAhora(a: DatosPagina['ahora']): string {
  if (a.abierto) return `Abierto · cierra a las ${hora12(a.cierra!)}`;
  if (!a.abre) return 'Cerrado';
  const cuando = a.abre.enDias === 0 ? 'hoy' : a.abre.enDias === 1 ? 'mañana' : `el ${DIAS[(new Date().getDay() + a.abre.enDias) % 7]}`;
  return `Cerrado · abre ${cuando} a las ${hora12(a.abre.hora)}`;
}

export function duracion(min: number | null): string | null {
  if (!min) return null;
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** El estilo Lujo va en su propio archivo, con sus tipografías: sólo se descarga si hace falta. */
const PaginaLujo = lazy(() => import('./PaginaLujo'));

export default function PaginaLavadero(props: Props) {
  if (props.datos.estilo === 'lujo') {
    return (
      <Suspense fallback={<div className="min-h-[60vh]" style={{ backgroundColor: '#0a0a0a' }} aria-busy="true" />}>
        <PaginaLujo {...props} />
      </Suspense>
    );
  }
  return <PaginaClasica {...props} />;
}

export interface Props {
  datos: DatosPagina;
  /** En la vista previa los enlaces no navegan. */
  vistaPrevia?: boolean;
}

function PaginaClasica({ datos: d, vistaPrevia }: Props) {
  const [abierta, setAbierta] = useState<number | null>(null);
  const color = d.color ?? COLOR_POR_DEFECTO;
  const sobreColor = textoSobre(color);
  const lugar = [d.direccion, d.ciudad].filter(Boolean).join(', ');
  const mapa = lugar ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${d.nombre}, ${lugar}`)}` : null;
  const whatsapp = d.telefono ? `https://wa.me/${soloDigitos(d.telefono)}?text=${encodeURIComponent(`Hola ${d.nombre}, `)}` : null;
  const lavados = d.servicios.filter((s) => !s.adicional);
  const adicionales = d.servicios.filter((s) => s.adicional);
  const externo = vistaPrevia ? { onClick: (e: { preventDefault(): void }) => e.preventDefault() } : { target: '_blank', rel: 'noopener' };

  return (
    <div className="@container bg-gray-50 text-gray-900 min-h-full">
      {/* Portada: la foto del lavadero o, si no hay, su color. */}
      <div
        className="relative h-40 @md:h-64 bg-cover bg-center"
        style={d.portada ? { backgroundImage: `url("${d.portada}")` } : { backgroundColor: color }}
      >
        {d.portada && <div aria-hidden="true" className="absolute inset-0 bg-linear-to-t from-black/50 to-transparent" />}
      </div>

      <div className="max-w-3xl mx-auto px-4 @md:px-8 pb-10">
        <header className="-mt-12 @md:-mt-16 relative flex flex-col items-start gap-3">
          <div
            className="w-24 h-24 @md:w-32 @md:h-32 rounded-2xl border-4 border-gray-50 overflow-hidden flex items-center justify-center text-3xl font-semibold shadow-lg"
            style={{ backgroundColor: d.logo ? '#ffffff' : color, color: sobreColor }}
          >
            {d.logo
              ? <img src={d.logo} alt={`Logo de ${d.nombre}`} className="w-full h-full object-contain" />
              : <span aria-hidden="true">{d.nombre.trim().charAt(0).toUpperCase()}</span>}
          </div>
          <div>
            <h1 className="text-2xl @md:text-4xl font-semibold leading-tight">{d.nombre}</h1>
            {d.eslogan && <p className="text-gray-600 mt-1 @md:text-lg">{d.eslogan}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-medium ${
                d.ahora.abierto ? 'bg-green-50 text-green-800' : 'bg-gray-100 text-gray-700'
              }`}
            >
              <span aria-hidden="true" className={`w-2 h-2 rounded-full ${d.ahora.abierto ? 'bg-green-600' : 'bg-gray-400'}`} />
              {textoAhora(d.ahora)}
            </span>
            {d.calificacion && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-gray-100 text-gray-800 font-medium">
                <Star aria-hidden="true" size={14} className="fill-current text-yellow-600" />
                {d.calificacion.promedio.toFixed(1).replace('.', ',')}
                <span className="text-gray-500 font-normal">({d.calificacion.total} opiniones)</span>
              </span>
            )}
          </div>
        </header>

        {/* Lo que el cliente vino a hacer. */}
        <div className="mt-6 grid grid-cols-2 @lg:grid-cols-3 gap-2 [&_svg]:shrink-0">
          {d.recibeReservas && (
            vistaPrevia ? (
              <span className="col-span-2 @lg:col-span-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-semibold" style={{ backgroundColor: color, color: sobreColor }}>
                <CalendarCheck aria-hidden="true" size={18} /> Reservar turno
              </span>
            ) : (
              <Link
                to={`/reservar/${d.slug}`}
                className="col-span-2 @lg:col-span-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-semibold hover:opacity-90 transition"
                style={{ backgroundColor: color, color: sobreColor }}
              >
                <CalendarCheck aria-hidden="true" size={18} /> Reservar turno
              </Link>
            )
          )}
          {whatsapp && (
            <BotonSecundario href={whatsapp} externo={externo}>
              <MessageCircle aria-hidden="true" size={18} /> WhatsApp
            </BotonSecundario>
          )}
          {mapa && (
            <BotonSecundario href={mapa} externo={externo}>
              <MapPin aria-hidden="true" size={18} /> Cómo llegar
            </BotonSecundario>
          )}
        </div>

        {d.sobre && (
          <Seccion titulo="Sobre nosotros">
            <p className="text-gray-700 whitespace-pre-line leading-relaxed">{d.sobre}</p>
          </Seccion>
        )}

        {lavados.length > 0 && (
          <Seccion titulo="Servicios y precios">
            <ul className="divide-y divide-gray-100 bg-white border border-gray-100 rounded-xl">
              {lavados.map((s) => <FilaServicio key={s.nombre} s={s} />)}
            </ul>
            {adicionales.length > 0 && (
              <>
                <h3 className="text-sm font-semibold text-gray-600 mt-5 mb-2">Adicionales</h3>
                <ul className="divide-y divide-gray-100 bg-white border border-gray-100 rounded-xl">
                  {adicionales.map((s) => <FilaServicio key={s.nombre} s={s} />)}
                </ul>
              </>
            )}
            <p className="text-xs text-gray-500 mt-2">El precio depende del tipo de vehículo.</p>
          </Seccion>
        )}

        {d.fotos.length > 0 && (
          <Seccion titulo="Nuestro trabajo">
            <ul className="grid grid-cols-2 @md:grid-cols-3 gap-2">
              {d.fotos.map((f, i) => (
                <li key={f.ruta}>
                  <button
                    type="button"
                    onClick={() => !vistaPrevia && setAbierta(i)}
                    aria-label={`Ver en grande el trabajo ${i + 1}`}
                    className="block w-full aspect-square rounded-xl overflow-hidden bg-gray-100 cursor-zoom-in"
                  >
                    <img src={f.url ?? ''} alt={`Trabajo ${i + 1} de ${d.nombre}`} loading="lazy" className="w-full h-full object-cover hover:scale-105 transition" />
                  </button>
                </li>
              ))}
            </ul>
            <VisorFotos
              fotos={d.fotos.filter((f) => f.url).map((f, i) => ({ url: f.url!, alt: `Trabajo ${i + 1} de ${d.nombre}` }))}
              indice={abierta}
              onCambiar={setAbierta}
              onCerrar={() => setAbierta(null)}
              titulo={`Fotos de ${d.nombre}`}
            />
          </Seccion>
        )}

        <Seccion titulo="Horario y ubicación">
          <ul className="space-y-2 text-gray-700">
            <li className="flex items-start gap-2">
              <Clock aria-hidden="true" size={18} className="mt-0.5 shrink-0 text-gray-500" />
              <span>{diasAbiertos(d.horario.diasCerrados)} · {hora12(d.horario.apertura)} a {hora12(d.horario.cierre)}</span>
            </li>
            {lugar && (
              <li className="flex items-start gap-2">
                <MapPin aria-hidden="true" size={18} className="mt-0.5 shrink-0 text-gray-500" />
                {mapa ? <a href={mapa} {...externo} className="underline underline-offset-2">{lugar}</a> : <span>{lugar}</span>}
              </li>
            )}
            {d.telefono && (
              <li className="flex items-start gap-2">
                <Phone aria-hidden="true" size={18} className="mt-0.5 shrink-0 text-gray-500" />
                <a href={vistaPrevia ? undefined : `tel:${d.telefono}`} className="underline underline-offset-2">{d.telefono}</a>
              </li>
            )}
            {d.instagram && (
              <li className="flex items-start gap-2">
                <ExternalLink aria-hidden="true" size={18} className="mt-0.5 shrink-0 text-gray-500" />
                <a href={`https://www.instagram.com/${d.instagram}/`} {...externo} className="underline underline-offset-2">
                  @{d.instagram} en Instagram
                </a>
              </li>
            )}
          </ul>
        </Seccion>

        <footer className="mt-12 pt-6 border-t border-gray-100 flex flex-wrap justify-between gap-2 text-xs text-gray-500">
          <Link to={`/privacidad/${d.slug}`} onClick={vistaPrevia ? (e) => e.preventDefault() : undefined} className="hover:text-gray-800">
            Tratamiento de datos
          </Link>
          <span>Hecho con Qlarity</span>
        </footer>
      </div>
    </div>
  );
}

function Seccion({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-lg @md:text-xl font-semibold mb-3">{titulo}</h2>
      {children}
    </section>
  );
}

function BotonSecundario({ href, externo, children }: { href: string; externo: object; children: ReactNode }) {
  return (
    <a
      href={href}
      {...externo}
      className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-semibold border border-gray-200 bg-white text-gray-900 hover:bg-gray-100 transition"
    >
      {children}
    </a>
  );
}

function FilaServicio({ s }: { s: DatosPagina['servicios'][number] }) {
  const dura = duracion(s.minutos);
  return (
    <li className="flex items-start justify-between gap-4 px-4 py-3">
      <div className="min-w-0">
        <p className="font-medium">{s.nombre}</p>
        {s.descripcion && <p className="text-sm text-gray-600 mt-0.5">{s.descripcion}</p>}
        {dura && <p className="text-xs text-gray-500 mt-0.5">{dura}</p>}
      </div>
      <p className="shrink-0 text-right">
        <span className="block text-xs text-gray-500">desde</span>
        <span className="font-semibold tabular-nums">{formatCOP(s.desde)}</span>
      </p>
    </li>
  );
}
