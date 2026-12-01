'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useFirebase } from '@/components/providers/firebase-provider';

interface AppTutorialModalProps {
  forceOpen?: boolean;
  onClose?: () => void;
}

interface TourStep {
  id: string;
  badge: string;
  title: string;
  icon: string;
  iconLabel: string;
  gradient: string;
  description: string;
  tip: string;
  targetId: string;
  mobileTargetId?: string;
}

export function AppTutorialModal({ forceOpen = false, onClose }: AppTutorialModalProps) {
  const { user, profile, userRole } = useFirebase();
  const [isOpen, setIsOpen] = useState(false);
  const [currentStep, setCurrentStep] = useState(0);
  const [dontShowAgain, setDontShowAgain] = useState(true);

  // Chave personalizada por usuário no localStorage
  const storageKey = user ? `pmpr_tour_seen_${user.uid}` : 'pmpr_tour_seen_guest';

  const isManager = userRole === 'admin' || userRole === 'master' || user?.email === 'heliomardejesus87@gmail.com';

  // Definição dos pontos principais com seus ícones destacados e elementos alvos
  const steps: TourStep[] = [
    {
      id: 'scale-card',
      badge: 'PONTO 1 • ESCALA PRINCIPAL',
      title: 'Próxima Escala & Alerta de Escalação',
      icon: 'event_available',
      iconLabel: 'Ícone: Próxima Escala',
      gradient: 'from-blue-600 via-indigo-600 to-blue-700',
      description: 'Este é o card central da sua tela inicial. Ele mostra o próximo serviço programado com data, horário, fardamento, local e chefe do serviço. Sempre que você for escalado, uma faixa azul com o aviso "VOCÊ ESTÁ NESSA ESCALA!" chamará sua atenção imediatamente.',
      tip: 'No celular, você pode deslizar a tela com o dedo para os lados (swipe) para alternar entre as próximas escalas!',
      targetId: 'tour-featured-scale',
      mobileTargetId: 'tour-featured-scale',
    },
    {
      id: 'scale-actions',
      badge: 'PONTO 2 • AÇÕES RÁPIDAS',
      title: 'Baixar PDF Oficial & Ver Efetivo',
      icon: 'picture_as_pdf',
      iconLabel: 'Ícones: PDF & Visualizar',
      gradient: 'from-red-600 via-rose-600 to-indigo-700',
      description: 'Na base do card da escala, toque no botão vermelho "PDF" para baixar o arquivo oficial formatado no seu celular com nome simplificado para compartilhar no WhatsApp. Clique em "Visualizar Escala Completa" para conferir todas as funções do efetivo.',
      tip: 'Ao abrir os detalhes de uma escala em que você está escalado, sua ciência é confirmada automaticamente ao comando!',
      targetId: 'tour-scale-actions',
      mobileTargetId: 'tour-scale-actions',
    },
    {
      id: 'upcoming-list',
      badge: 'PONTO 3 • AGENDA COMPLETA',
      title: 'Próximas Escalas da Semana & Histórico',
      icon: 'schedule',
      iconLabel: 'Ícone: Agenda & Horários',
      gradient: 'from-emerald-600 via-teal-600 to-blue-700',
      description: 'Aqui você acompanha a sequência de todos os compromissos agendados em ordem cronológica. Assim que o horário de um serviço começa, a próxima escala assume o primeiro lugar automaticamente, mesmo que seja nos dias seguintes. Abaixo, consulte as escalas concluídas.',
      tip: 'Toque no botão "Abrir" em qualquer cartão para consultar os detalhes daquele evento específico.',
      targetId: 'tour-upcoming-scales',
      mobileTargetId: 'tour-upcoming-scales',
    },
    {
      id: 'nav-scales',
      badge: 'PONTO 4 • NAVEGAÇÃO',
      title: 'Menu Escalas & Calendário Mensal',
      icon: 'format_list_bulleted',
      iconLabel: 'Ícone: Menu de Escalas',
      gradient: 'from-blue-500 via-indigo-600 to-cyan-600',
      description: 'Acesse o menu "Escalas" para ver o calendário mensal interativo e a listagem geral de todos os serviços da Banda de Música. É a melhor forma de visualizar sua rotina do mês e planejar suas escalas futuras com antecedência.',
      tip: 'Disponível no menu lateral (computador) e na barra superior de ícones (celular).',
      targetId: 'tour-nav-scales',
      mobileTargetId: 'tour-nav-scales-mobile',
    },
    {
      id: 'nav-notices',
      badge: 'PONTO 5 • COMUNICAÇÃO',
      title: 'Avisos Oficiais do Comando',
      icon: 'notifications_active',
      iconLabel: 'Ícone: Avisos & Alertas',
      gradient: 'from-amber-500 via-orange-600 to-red-600',
      description: 'O ícone do sino e o menu "Avisos" trazem ordens de serviço, comunicados internos do comando e avisos em tempo real de novas escalas publicadas. Um contador numérico alerta você sempre que houver novidades não lidas.',
      tip: 'Mantenha as notificações ativadas no seu celular para receber comunicados instantâneos.',
      targetId: 'tour-nav-notices',
      mobileTargetId: 'tour-nav-notices-mobile',
    },
    {
      id: 'nav-profile',
      badge: 'PONTO 6 • SEU PERFIL',
      title: 'Perfil Militar, Afastamentos & Ajuda',
      icon: 'person',
      iconLabel: 'Ícone: Perfil do Militar',
      gradient: 'from-purple-600 via-indigo-600 to-blue-600',
      description: 'No menu "Perfil", você confere seus dados de graduação, instrumento musical e períodos de afastamentos (férias, licenças). Se quiser rever esta demonstração a qualquer momento, basta tocar no ícone de interrogação (?) no topo ou no botão dentro do seu perfil!',
      tip: 'Você também pode alterar sua foto e atualizar seus dados cadastrais pelo perfil.',
      targetId: 'tour-nav-profile',
      mobileTargetId: 'tour-nav-profile-mobile',
    },
    ...(isManager
      ? [
          {
            id: 'nav-manager',
            badge: 'PONTO 7 • GESTÃO DO COMANDO',
            title: 'Painel Gestor & Relatórios Operacionais',
            icon: 'shield_person',
            iconLabel: 'Ícone: Painel Gestor',
            gradient: 'from-blue-700 via-slate-800 to-indigo-900',
            description: 'Como Gestor/Comando, você tem acesso ao módulo para criar novas escalas musicais e escalas de apoio operacional (com controle de OPMs apoiadas, equalização de horas de serviço) e tabelas analíticas gerenciais para tomada de decisão.',
            tip: 'Crie escalas com múltiplos serviços simultâneos com total controle de efetivo.',
            targetId: 'tour-nav-manager',
            mobileTargetId: 'tour-nav-manager-mobile',
          },
        ]
      : []),
  ];

  // Controle de abertura inicial
  useEffect(() => {
    if (forceOpen) {
      setCurrentStep(0);
      setIsOpen(true);
      return;
    }

    if (!user) return;

    const seen = localStorage.getItem(storageKey);
    if (!seen) {
      const timer = setTimeout(() => {
        setIsOpen(true);
      }, 600);
      return () => clearTimeout(timer);
    }
  }, [user, forceOpen, storageKey]);

  // Efeito para destacar visualmente e rolar suavemente até o elemento alvo na tela real
  const highlightTargetElement = useCallback((stepIndex: number) => {
    if (typeof document === 'undefined') return;

    // Remove destaque de elementos anteriores
    document.querySelectorAll('.tour-highlight-active').forEach((el) => {
      el.classList.remove('tour-highlight-active');
    });

    const step = steps[stepIndex];
    if (!step) return;

    // Busca o elemento desktop ou mobile
    const target =
      document.getElementById(step.targetId) ||
      (step.mobileTargetId ? document.getElementById(step.mobileTargetId) : null);

    if (target) {
      target.classList.add('tour-highlight-active');
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [steps]);

  useEffect(() => {
    if (isOpen) {
      highlightTargetElement(currentStep);
    } else {
      // Limpa ao fechar
      if (typeof document !== 'undefined') {
        document.querySelectorAll('.tour-highlight-active').forEach((el) => {
          el.classList.remove('tour-highlight-active');
        });
      }
    }
  }, [isOpen, currentStep, highlightTargetElement]);

  const handleDismiss = () => {
    if (dontShowAgain) {
      localStorage.setItem(storageKey, 'true');
    }
    setIsOpen(false);
    if (onClose) onClose();
  };

  const handleNext = () => {
    if (currentStep < steps.length - 1) {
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

  const cur = steps[currentStep] || steps[0];

  return (
    <>
      {/* Estilo injetado para o anel de foco luminoso no elemento real */}
      <style jsx global>{`
        .tour-highlight-active {
          position: relative !important;
          z-index: 50 !important;
          box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.9), 0 0 50px 10px rgba(37, 99, 235, 0.6) !important;
          border-radius: 1.5rem !important;
          transition: all 0.3s ease-in-out !important;
        }
      `}</style>

      <AnimatePresence>
        {isOpen && (
          <div className="fixed inset-0 z-50 flex flex-col justify-end sm:justify-center items-center p-3 sm:p-6 pointer-events-none select-none">
            
            {/* Camada translúcida sobre a tela de início (deixa a tela visível abaixo) */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={handleDismiss}
              className="fixed inset-0 bg-black/65 backdrop-blur-[2px] pointer-events-auto transition-opacity"
            />

            {/* Container Principal do Tour Guiado */}
            <motion.div
              key={cur.id}
              initial={{ opacity: 0, y: 30, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 20, scale: 0.96 }}
              transition={{ type: 'spring', damping: 26, stiffness: 320 }}
              className="relative w-full max-w-lg rounded-3xl bg-[#0b101b]/95 border border-white/[0.12] shadow-2xl shadow-black/90 p-5 sm:p-6 backdrop-blur-2xl pointer-events-auto z-50 text-white flex flex-col gap-4 max-h-[85vh] overflow-y-auto"
            >
              {/* Topo: Badge do Passo e Botão Fechar com 1 Clique */}
              <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-blue-500/15 text-blue-400 border border-blue-500/30">
                  <span className="material-symbols-outlined text-[15px]">radar</span>
                  <span>{cur.badge}</span>
                  <span className="opacity-50">•</span>
                  <span>{currentStep + 1} de {steps.length}</span>
                </span>

                <button
                  type="button"
                  onClick={handleDismiss}
                  title="Pular demonstração e usar o aplicativo"
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-xl bg-white/[0.04] hover:bg-white/[0.10] text-slate-300 hover:text-white text-xs font-bold transition-all border border-white/[0.08] cursor-pointer"
                >
                  <span>Pular</span>
                  <span className="material-symbols-outlined text-[15px]">close</span>
                </button>
              </div>

              {/* BLOCO CENTRAL: Ícone Gigante Destacado com Aura Pulsante + Título */}
              <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 pt-1">
                {/* Ícone Destacado com Efeito Holográfico e Anéis de Pulso */}
                <div className="relative flex items-center justify-center shrink-0">
                  {/* Anéis de Pulso / Radar Luminoso */}
                  <div className="absolute size-20 rounded-3xl bg-blue-500/25 animate-ping opacity-60" />
                  <div className="absolute size-18 rounded-3xl bg-blue-500/30 animate-pulse" />

                  {/* Badge Principal com o Ícone em Alto Destaque */}
                  <div className={`relative size-16 sm:size-18 rounded-2xl bg-gradient-to-br ${cur.gradient} border-2 border-white/30 shadow-xl shadow-blue-500/40 flex items-center justify-center text-white`}>
                    <span className="material-symbols-outlined text-[36px] sm:text-[40px] drop-shadow-md">
                      {cur.icon}
                    </span>
                  </div>
                </div>

                {/* Título do Ponto e Tag do Ícone */}
                <div className="flex flex-col text-center sm:text-left min-w-0">
                  <span className="text-[10px] font-black uppercase tracking-widest text-blue-400 flex items-center justify-center sm:justify-start gap-1">
                    <span className="material-symbols-outlined text-[14px]">touch_app</span>
                    {cur.iconLabel}
                  </span>
                  <h3 className="text-base sm:text-lg font-black text-white tracking-tight leading-snug mt-0.5">
                    {cur.title}
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-300 mt-2 leading-relaxed">
                    {cur.description}
                  </p>
                </div>
              </div>

              {/* Caixa de Dica Prática de Uso */}
              <div className="p-3.5 rounded-2xl bg-blue-500/10 border border-blue-500/20 flex items-start gap-2.5 text-xs text-blue-200">
                <span className="material-symbols-outlined text-[18px] text-blue-400 shrink-0 mt-0.5">lightbulb</span>
                <span className="leading-relaxed">{cur.tip}</span>
              </div>

              {/* Rodapé: Checkbox de Lembrança + Botões Voltar / Próximo */}
              <div className="pt-2 border-t border-white/[0.08] flex flex-col gap-3">
                <label className="flex items-center gap-2 cursor-pointer select-none group">
                  <input
                    type="checkbox"
                    checked={dontShowAgain}
                    onChange={(e) => setDontShowAgain(e.target.checked)}
                    className="size-3.5 rounded border-white/20 text-blue-600 focus:ring-blue-500 bg-white/10 cursor-pointer"
                  />
                  <span className="text-[11px] text-slate-400 group-hover:text-slate-200 transition-colors">
                    Não exibir esta demonstração ao abrir a tela inicial
                  </span>
                </label>

                <div className="flex items-center justify-between gap-2 pt-1">
                  {/* Indicadores de bolinhas do passo */}
                  <div className="flex items-center gap-1.5">
                    {steps.map((_, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setCurrentStep(idx)}
                        className={`size-2 rounded-full transition-all cursor-pointer ${
                          idx === currentStep ? 'w-5 bg-blue-500' : 'bg-white/20 hover:bg-white/40'
                        }`}
                        title={`Ir para o ponto ${idx + 1}`}
                      />
                    ))}
                  </div>

                  {/* Controles de Navegação */}
                  <div className="flex items-center gap-2">
                    {currentStep > 0 && (
                      <button
                        type="button"
                        onClick={handlePrev}
                        className="px-3.5 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 hover:text-white text-xs font-bold transition-all border border-white/[0.08] cursor-pointer"
                      >
                        Voltar
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleNext}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-black shadow-lg shadow-blue-900/50 border border-blue-400/30 transition-all active:scale-95 cursor-pointer"
                    >
                      <span>{currentStep === steps.length - 1 ? 'Concluir' : 'Próximo'}</span>
                      <span className="material-symbols-outlined text-[16px]">
                        {currentStep === steps.length - 1 ? 'check' : 'arrow_forward'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
