/**
 * La página pública del lavadero: `qlarity…/<slug>`. Ver
 * components/PaginaLavadero.tsx y, en el backend, modules/pagina/pagina.ts.
 */
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import PaginaLavadero, { type DatosPagina } from '../components/PaginaLavadero';
import { api } from '../lib/api';

export default function PaginaPublicaPage() {
  const { slug = '' } = useParams();
  const [datos, setDatos] = useState<DatosPagina | null>(null);
  const [noExiste, setNoExiste] = useState(false);

  useEffect(() => {
    let vigente = true;
    api<DatosPagina>(`/publico/lavaderos/${encodeURIComponent(slug.toLowerCase())}/pagina`)
      .then((d) => {
        if (!vigente) return;
        setDatos(d);
        document.title = d.eslogan ? `${d.nombre} · ${d.eslogan}` : d.nombre;
      })
      .catch(() => vigente && setNoExiste(true));
    return () => { vigente = false; };
  }, [slug]);

  if (noExiste) {
    return (
      <main className="min-h-screen bg-gray-50 flex items-center justify-center px-4">
        <div className="max-w-sm text-center">
          <h1 className="text-2xl font-semibold text-gray-900">No encontramos esta página</h1>
          <p className="text-gray-600 mt-3">Revisa el enlace o pídeselo de nuevo al lavadero.</p>
          <Link to="/" className="inline-block mt-6 text-sm font-semibold text-brand-700 underline underline-offset-2">Ir a Qlarity</Link>
        </div>
      </main>
    );
  }
  if (!datos) return <div className="min-h-screen bg-gray-50" aria-busy="true" />;
  return (
    <main className="min-h-screen bg-gray-50">
      <PaginaLavadero datos={datos} />
    </main>
  );
}
