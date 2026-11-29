// Tipos mínimos de proxy-addr (viene con Express, sin @types).
declare module 'proxy-addr' {
  interface ProxyAddr {
    compile(confiables: string | string[]): (direccion: string, indice: number) => boolean;
  }
  const proxyaddr: ProxyAddr;
  export default proxyaddr;
}
