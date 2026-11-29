/**
 * La foto de perfil del vehículo: para reconocer el carro cuando llega.
 *
 * Una sola por vehículo. Se toma con la cámara o se elige una de las fotos de
 * recepción («Usar como foto del carro»). No vence como las de recepción.
 * Sólo el carro: la persona no tiene por qué salir.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CarFront, Trash2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { achicarFoto } from '../lib/imagenes';
import { useToast } from './ui';

/** Lo dispara «Usar como foto del carro» en las fotos de recepción. */
export const EVENTO_FOTO_VEHICULO = 'qlarity:foto-vehiculo';

/** Sube una imagen como foto del vehículo y avisa a quien la esté mostrando. */
export async function ponerFotoVehiculo(vehicleId: string, imagen: Blob): Promise<void> {
  // Una foto bajada de Storage puede llegar sin tipo; el servidor igual
  // comprueba por los bytes que sea JPEG, PNG o WebP.
  const tipo = imagen.type.startsWith('image/') ? imagen.type : 'image/jpeg';
  await api(`/vehicles/${vehicleId}/foto`, { method: 'PUT', body: new Blob([imagen], { type: tipo }) });
  window.dispatchEvent(new CustomEvent(EVENTO_FOTO_VEHICULO, { detail: vehicleId }));
}

export default function FotoVehiculo({ vehicleId, placa }: { vehicleId: string; placa: string }) {
  const toast = useToast();
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  const [sinConfigurar, setSinConfigurar] = useState(false);
  const [subiendo, setSubiendo] = useState(false);
  const entrada = useRef<HTMLInputElement>(null);

  const cargar = useCallback(() => {
    api<{ url: string | null }>(`/vehicles/${vehicleId}/foto`)
      .then((r) => setUrl(r.url))
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 503) setSinConfigurar(true);
        setUrl(null);
      });
  }, [vehicleId]);

  useEffect(cargar, [cargar]);
  useEffect(() => {
    const alCambiar = (e: Event) => {
      if ((e as CustomEvent<string>).detail === vehicleId) cargar();
    };
    window.addEventListener(EVENTO_FOTO_VEHICULO, alCambiar);
    return () => window.removeEventListener(EVENTO_FOTO_VEHICULO, alCambiar);
  }, [vehicleId, cargar]);

  const alElegir = async (archivos: FileList | null) => {
    const archivo = archivos?.[0];
    if (!archivo) return;
    setSubiendo(true);
    try {
      await ponerFotoVehiculo(vehicleId, await achicarFoto(archivo));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSubiendo(false);
      if (entrada.current) entrada.current.value = '';
    }
  };

  const quitar = async () => {
    try {
      await api(`/vehicles/${vehicleId}/foto`, { method: 'DELETE' });
      setUrl(null);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  if (sinConfigurar) return null;

  return (
    <div className="flex items-center gap-4" data-testid="foto-vehiculo">
      <div className="w-28 h-20 shrink-0 rounded-lg overflow-hidden border border-gray-100 bg-gray-50 grid place-items-center">
        {url ? (
          <img src={url} alt={`Foto del vehículo ${placa}`} className="w-full h-full object-cover" />
        ) : (
          <CarFront aria-hidden="true" size={28} strokeWidth={1.4} className="text-gray-300" />
        )}
      </div>
      <div className="flex-1 min-w-0 space-y-1.5">
        <p className="text-xs text-gray-500">
          {url === undefined ? 'Cargando…' : url ? 'Para reconocerlo cuando llegue.' : 'Sin foto. Sólo el carro, sin personas.'}
        </p>
        <div className="flex flex-wrap gap-2">
          <input
            ref={entrada}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            data-testid="entrada-foto-vehiculo"
            onChange={(e) => void alElegir(e.target.files)}
          />
          <button
            type="button"
            onClick={() => entrada.current?.click()}
            disabled={subiendo}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-800 hover:border-gray-300 disabled:opacity-60"
          >
            <Camera size={14} aria-hidden="true" />
            {subiendo ? 'Subiendo…' : url ? 'Cambiar foto' : 'Tomar foto del carro'}
          </button>
          {url && (
            <button
              type="button"
              onClick={() => void quitar()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-gray-500 hover:text-gray-800"
            >
              <Trash2 size={14} aria-hidden="true" /> Quitar
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
