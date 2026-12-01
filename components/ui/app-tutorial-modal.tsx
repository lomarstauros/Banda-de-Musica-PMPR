'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useFirebase } from '@/components/providers/firebase-provider';
import { SPLASH_DONE_EVENT, SPLASH_SESSION_KEY } from '@/components/ui/app-splash-screen';

interface AppTutorialModalProps {
  forceOpen?: boolean;
  onClose?: () => void;
}

interface TourStep {
  id: string;
  title: string;
  icon: string;
  description: string;
  targetIds: string[];
}

interface RectBox {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

function findVisibleElement(ids: string[]): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  for (const id of ids) {
    const el = document.getElementById(id);
    if (el) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return el;
      }
    }
  }
  return null;
}

export function AppTutorialModal({ forceOpen = false, onClose }: AppTutorialModalProps) {
  const { user, userRole } = useFirebase();
  const [isOpen, setIsOpen] = useState(false);
  const [currentStep, setCurrentStep] = useState(0);
  const [dontShowAgain, setDontShowAgain] = useState(true);
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);
  const [viewport, setViewport] = useState<{ w: number; h: number }>({ w: 1200, h: 800 });

  const storageKey = user ? `pmpr_tour_seen_${user.uid}` : 'pmpr_tour_seen_guest';
  const isManager =
    userRole === 'admin' ||
    userRole === 'master' ||
    user?.email === 'heliomardejesus87@gmail.com';

  const allSteps: TourStep[] = useMemo(
    () => [
      {
        id: 'scale-card',
        title: 'Próxima Escala',
        icon: 'event_available',
        description:
          'Seu próximo serviço aparece aqui. Se você estiver escalado, o aviso azul destaca o card. No celular, deslize para o lado.',
        targetIds: ['tour-featured-scale'],
      },
      {
        id: 'scale-actions',
        title: 'PDF e Escala Completa',
        icon: 'picture_as_pdf',
        description:
          'Baixe o PDF oficial com 1 toque ou abra a escala completa para ver o efetivo e confirmar ciência.',
        targetIds: ['tour-scale-actions'],
      },
      {
        id: 'upcoming-list',
        title: 'Próximas Escalas',
        icon: 'schedule',
        description:
          'Agenda em ordem de data. Assim que um serviço inicia, o próximo assume o primeiro lugar automaticamente.',
        targetIds: ['tour-upcoming-scales'],
      },
      {
        id: 'nav-scales',
        title: 'Escalas e Calendário',
        icon: 'format_list_bulleted',
        description:
          'Consulte todas as escalas do mês em formato de lista ou calendário interativo.',
        targetIds: ['tour-nav-scales', 'tour-nav-scales-mobile'],
      },
      {
        id: 'nav-notices',
        title: 'Avisos do Comando',
        icon: 'notifications_active',
        description:
          'Comunicados oficiais, ordens de serviço e alertas sempre que novas escalas forem publicadas.',
        targetIds: ['tour-nav-notices', 'tour-nav-notices-mobile'],
      },
      {
        id: 'nav-profile',
        title: 'Seu Perfil',
        icon: 'person',
        description:
          'Veja seus dados, afastamentos e reabra esta demonstração quando quiser.',
        targetIds: ['tour-nav-profile', 'tour-nav-profile-mobile'],
      },
      ...(isManager
        ? [
            {
              id: 'nav-manager',
              title: 'Painel Gestor',
              icon: 'shield_person',
              description:
                'Crie escalas musicais ou operacionais e acompanhe o efetivo da Banda.',
              targetIds: ['tour-nav-manager', 'tour-nav-manager-mobile'],
            },
          ]
        : []),
    ],
    [isManager]
  );

  // Filtra apenas os passos cujos elementos reais existem visíveis no DOM no momento
  const [visibleSteps, setVisibleSteps] = useState<TourStep[]>(allSteps);

  const refreshVisibleSteps = useCallback(() => {
    const found = allSteps.filter((s) => findVisibleElement(s.targetIds) !== null);
    setVisibleSteps(found.length > 0 ? found : allSteps);
  }, [allSteps]);

  // Controle de abertura automática na primeira visita ou forçada pelo botão de ajuda
  useEffect(() => {
    if (forceOpen) {
      refreshVisibleSteps();
      setCurrentStep(0);
      setIsOpen(true);
      return;
    }

    if (!user) return;

    const seen = localStorage.getItem(storageKey);
    if (seen) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const openTour = () => {
      timer = setTimeout(() => {
        refreshVisibleSteps();
        setCurrentStep(0);
        setIsOpen(true);
      }, 650);
    };

    // Aguarda a tela de abertura (2s) concluir antes de iniciar o tour na tela inicial
    let splashDone = true;
    try {
      splashDone = sessionStorage.getItem(SPLASH_SESSION_KEY) === '1';
    } catch {}

    if (splashDone) {
      openTour();
      return () => {
        if (timer) clearTimeout(timer);
      };
    }

    const handleSplashDone = () => openTour();
    window.addEventListener(SPLASH_DONE_EVENT, handleSplashDone, { once: true });
    return () => {
      window.removeEventListener(SPLASH_DONE_EVENT, handleSplashDone);
      if (timer) clearTimeout(timer);
    };
  }, [user, forceOpen, storageKey, refreshVisibleSteps]);

  const activeStep = visibleSteps[currentStep] || visibleSteps[0];

  // Mede a posição exata do elemento real na tela
  const measureTarget = useCallback(() => {
    if (typeof window === 'undefined' || !activeStep) return;
    setViewport({ w: window.innerWidth, h: window.innerHeight });

    const el = findVisibleElement(activeStep.targetIds);
    if (!el) {
      setTargetRect(null);
      return;
    }

    const r = el.getBoundingClientRect();
    setTargetRect({
      top: r.top,
      left: r.left,
      right: r.right,
      bottom: r.bottom,
      width: r.width,
      height: r.height,
    });
  }, [activeStep]);

  // Faz scroll suave até o elemento e acompanha posição em scroll/resize
  useEffect(() => {
    if (!isOpen || !activeStep) return;

    const el = findVisibleElement(activeStep.targetIds);
    if (el) {
      const isNavItem = activeStep.id.startsWith('nav-');
      el.scrollIntoView({
        behavior: 'smooth',
        block: isNavItem ? 'nearest' : 'center',
        inline: 'center',
      });
    }

    measureTarget();

    // Recalcula enquanto o scroll suave termina
    const timers = [100, 250, 450, 700].map((ms) => setTimeout(measureTarget, ms));

    const handleUpdate = () => measureTarget();
    window.addEventListener('scroll', handleUpdate, true);
    window.addEventListener('resize', handleUpdate);

    return () => {
      timers.forEach(clearTimeout);
      window.removeEventListener('scroll', handleUpdate, true);
      window.removeEventListener('resize', handleUpdate);
    };
  }, [isOpen, currentStep, activeStep, measureTarget]);

  // Fecha com tecla Escape
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleDismiss();
      if (e.key === 'ArrowRight') handleNext();
      if (e.key === 'ArrowLeft') handlePrev();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleDismiss = () => {
    if (dontShowAgain) {
      localStorage.setItem(storageKey, 'true');
    }
    setIsOpen(false);
    if (onClose) onClose();
  };

  const handleNext = () => {
    if (currentStep < visibleSteps.length - 1) {
      setCurrentStep((prev) => prev + 1);
    } else {
      handleDismiss();
    }
  };

  const handlePrev = () => {
    if (currentStep > 0) {
      setCurrentStep((prev) => prev - 1);
    }
  };

  // Cálculo inteligente de posicionamento do balão para NUNCA cobrir o botão real
  const tooltipLayout = useMemo(() => {
    const tooltipW = Math.min(310, viewport.w - 24);
    const estH = 178;
    const margin = 12;
    const gap = 14;

    if (!targetRect) {
      return {
        style: {
          width: tooltipW,
          left: (viewport.w - tooltipW) / 2,
          bottom: 24,
        } as React.CSSProperties,
        arrow: null as 'top' | 'bottom' | 'left' | null,
        arrowOffset: 0,
      };
    }

    const centerX = targetRect.left + targetRect.width / 2;
    const centerY = targetRect.top + targetRect.height / 2;

    // 1. Desktop Sidebar à esquerda: coloca o balão à direita do item
    if (viewport.w >= 1024 && targetRect.left < 280 && targetRect.right + gap + tooltipW < viewport.w - margin) {
      const top = Math.max(margin, Math.min(viewport.h - estH - margin, centerY - estH / 2));
      const arrowOffset = Math.max(20, Math.min(estH - 24, centerY - top));
      return {
        style: {
          width: tooltipW,
          left: targetRect.right + gap,
          top,
        } as React.CSSProperties,
        arrow: 'left' as const,
        arrowOffset,
      };
    }

    const clampedLeft = Math.max(margin, Math.min(viewport.w - tooltipW - margin, centerX - tooltipW / 2));
    const arrowOffsetX = Math.max(20, Math.min(tooltipW - 24, centerX - clampedLeft));

    const spaceBelow = viewport.h - targetRect.bottom;
    const spaceAbove = targetRect.top;

    // 2. Espaço livre abaixo do elemento: coloca abaixo com seta para cima
    if (spaceBelow >= estH + gap + margin) {
      return {
        style: {
          width: tooltipW,
          left: clampedLeft,
          top: targetRect.bottom + gap,
        } as React.CSSProperties,
        arrow: 'top' as const,
        arrowOffset: arrowOffsetX,
      };
    }

    // 3. Espaço livre acima do elemento: coloca acima com seta para baixo
    if (spaceAbove >= estH + gap + margin) {
      return {
        style: {
          width: tooltipW,
          left: clampedLeft,
          bottom: viewport.h - targetRect.top + gap,
        } as React.CSSProperties,
        arrow: 'bottom' as const,
        arrowOffset: arrowOffsetX,
      };
    }

    // 4. Fallback para cards muito altos (ex: card principal no celular): ancora compacto embaixo
    return {
      style: {
        width: tooltipW,
        left: (viewport.w - tooltipW) / 2,
        bottom: 14,
      } as React.CSSProperties,
      arrow: null as 'top' | 'bottom' | 'left' | null,
      arrowOffset: 0,
    };
  }, [targetRect, viewport]);

  const pad = 6;
  const spotStyle: React.CSSProperties | undefined = targetRect
    ? {
        top: Math.max(2, targetRect.top - pad),
        left: Math.max(2, targetRect.left - pad),
        width: targetRect.width + pad * 2,
        height: targetRect.height + pad * 2,
      }
    : undefined;

  return (
    <AnimatePresence>
      {isOpen && activeStep && (
        <div className="fixed inset-0 z-[90] pointer-events-none select-none">
          {/* Camada clicável transparente para pular com 1 clique fora do balão */}
          <div
            onClick={handleDismiss}
            className="fixed inset-0 pointer-events-auto cursor-pointer"
            style={{
              backgroundColor: targetRect ? 'transparent' : 'rgba(4, 8, 16, 0.48)',
            }}
            title="Clique em qualquer lugar para fechar a demonstração"
          />

          {/* Recorte Transparente (Spotlight real sem blur sobre o botão/ícone) */}
          {spotStyle && (
            <motion.div
              key="tour-spotlight"
              initial={false}
              animate={{
                top: spotStyle.top,
                left: spotStyle.left,
                width: spotStyle.width,
                height: spotStyle.height,
              }}
              transition={{ type: 'spring', stiffness: 320, damping: 32 }}
              className="fixed rounded-2xl pointer-events-none z-[92]"
              style={{
                // Fundo fora do recorte bem suave (0.48) para manter a tela legível e o botão 100% nítido
                boxShadow:
                  '0 0 0 9999px rgba(4, 8, 16, 0.48), 0 0 0 2.5px rgba(96, 165, 250, 0.95), 0 0 24px 3px rgba(59, 130, 246, 0.55)',
              }}
            >
              {/* Anel pulsante discreto ao redor do elemento real */}
              <div className="absolute -inset-1 rounded-2xl border-2 border-blue-400/70 animate-pulse pointer-events-none" />
            </motion.div>
          )}

          {/* Balão Compacto Explicativo (posicionado fora do botão destacado) */}
          <motion.div
            key={activeStep.id}
            initial={{ opacity: 0, scale: 0.95, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 6 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            style={tooltipLayout.style}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-[100] pointer-events-auto rounded-2xl bg-[#0b101b]/92 backdrop-blur-xl border border-blue-400/35 shadow-2xl shadow-black/80 p-3.5 text-white flex flex-col gap-2.5"
          >
            {/* Setinha direcional apontando para o botão real */}
            {tooltipLayout.arrow === 'top' && (
              <div
                style={{ left: tooltipLayout.arrowOffset - 6 }}
                className="absolute -top-1.5 size-3 rotate-45 bg-[#0b101b] border-l border-t border-blue-400/35"
              />
            )}
            {tooltipLayout.arrow === 'bottom' && (
              <div
                style={{ left: tooltipLayout.arrowOffset - 6 }}
                className="absolute -bottom-1.5 size-3 rotate-45 bg-[#0b101b] border-r border-b border-blue-400/35"
              />
            )}
            {tooltipLayout.arrow === 'left' && (
              <div
                style={{ top: tooltipLayout.arrowOffset - 6 }}
                className="absolute -left-1.5 size-3 rotate-45 bg-[#0b101b] border-l border-b border-blue-400/35"
              />
            )}

            {/* Linha Superior: Ícone compacto + Título + Contador + Fechar */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="size-7 rounded-lg bg-blue-600/25 border border-blue-400/40 text-blue-400 flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[17px]">
                    {activeStep.icon}
                  </span>
                </div>
                <h3 className="text-xs sm:text-sm font-black text-white tracking-tight truncate">
                  {activeStep.title}
                </h3>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[10px] font-bold text-blue-400 bg-blue-500/15 border border-blue-500/25 px-1.5 py-0.5 rounded-md">
                  {currentStep + 1}/{visibleSteps.length}
                </span>
                <button
                  type="button"
                  onClick={handleDismiss}
                  title="Pular demonstração"
                  className="size-6 rounded-lg bg-white/[0.06] hover:bg-white/[0.14] text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]">close</span>
                </button>
              </div>
            </div>

            {/* Texto Curto e Preciso */}
            <p className="text-xs text-slate-200 leading-relaxed">
              {activeStep.description}
            </p>

            {/* Rodapé Compacto: Checkbox + Navegação */}
            <div className="pt-2 border-t border-white/[0.08] flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 cursor-pointer select-none min-w-0">
                <input
                  type="checkbox"
                  checked={dontShowAgain}
                  onChange={(e) => setDontShowAgain(e.target.checked)}
                  className="size-3.5 rounded border-white/25 text-blue-600 focus:ring-blue-500 bg-white/10 cursor-pointer shrink-0"
                />
                <span className="text-[10px] text-slate-400 truncate">
                  Não mostrar de novo
                </span>
              </label>

              <div className="flex items-center gap-1.5 shrink-0">
                {currentStep > 0 && (
                  <button
                    type="button"
                    onClick={handlePrev}
                    className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 hover:text-white text-[11px] font-bold transition-colors cursor-pointer"
                  >
                    Voltar
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleNext}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-black shadow-md shadow-blue-900/40 transition-all active:scale-95 cursor-pointer"
                >
                  <span>{currentStep === visibleSteps.length - 1 ? 'Concluir' : 'Próximo'}</span>
                  <span className="material-symbols-outlined text-[14px]">
                    {currentStep === visibleSteps.length - 1 ? 'check' : 'arrow_forward'}
                  </span>
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
