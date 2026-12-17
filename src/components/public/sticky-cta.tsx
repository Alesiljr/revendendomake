"use client";

import { useEffect, useState } from "react";

/** Barra fixa no rodapé do celular: aparece depois que a pessoa passa do topo. */
export function StickyCta({ href }: { href: string }) {
  const [ver, setVer] = useState(false);
  useEffect(() => {
    const f = () => setVer(window.scrollY > 400);
    f();
    window.addEventListener("scroll", f, { passive: true });
    return () => window.removeEventListener("scroll", f);
  }, []);
  return (
    <div
      className={`md:hidden fixed inset-x-0 bottom-0 z-40 bg-neutral-900 border-t border-white/10 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center gap-3 transition-transform duration-300 ${ver ? "translate-y-0" : "translate-y-full"}`}
    >
      <div className="leading-tight">
        <p className="text-white font-extrabold text-lg">R$ 29,99</p>
        <p className="text-neutral-400 text-[11px]">pagamento único</p>
      </div>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        data-track="cta-sticky-comecar-agora"
        className="flex-1 text-center bg-yellow-400 text-neutral-900 font-extrabold text-sm py-3 rounded-xl shadow-lg"
      >
        QUERO COMEÇAR AGORA
      </a>
    </div>
  );
}
