/**
 * dsh-memory browser module: a "Memory" switch in the model/reasoning menu,
 * settled through the stock /memory command. Controls are self-contained
 * copies of the host patterns (Agent Teams switch row, Tooltip bubble),
 * renamed under this plugin's prefix.
 */
window.__ModuleLoader__.load({
  id: 'dsh-memory',
  factory(require) {
    const React = require('react')
    const { useState, useRef, useEffect, useId } = React
    const h = React.createElement

    const NS = 'dsh-memory'
    const PROJECTION_KEY = 'memoryTools'
    const ANCHOR_NAME = '--dsh-memory-info-anchor'

    const dictionaries = {
      en: {
        label: 'Memory',
        failed: 'Could not change the memory setting. Try again: {message}',
        infoLabel: 'About memory',
        tooltipOn: 'Memory is on for this session.\nTurn it off to hide all memory tools and both runtime-context blocks.\nOnly you can change this — with the switch or /memory; the model cannot. The choice is pinned to this chat.',
        tooltipOff: 'Memory is off for this session.\nMemory tools are not offered and neither memory block is sent in runtime context.\nTurn it on with the switch or /memory; the choice is pinned to this chat.',
      },
      ru: {
        label: 'Память',
        failed: 'Не удалось изменить настройку памяти. Повторите попытку: {message}',
        infoLabel: 'О памяти',
        tooltipOn: 'Память включена для этой сессии.\nВыключите, чтобы скрыть все инструменты памяти и оба блока runtime-context.\nМенять может только пользователь — переключателем или /memory; модель не может. Выбор закреплён за чатом.',
        tooltipOff: 'Память выключена для этой сессии.\nИнструменты памяти не предлагаются, а оба блока памяти не отправляются в runtime context.\nВключите переключателем или /memory; выбор закреплён за чатом.',
      },
    }

    /** Host icon copy (16×16 outline set, drawn at 11px like the host's info button). */
    const InfoIcon = () =>
      h('svg', { viewBox: '0 0 16 16', width: 11, height: 11, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
        h('circle', { cx: 8, cy: 8, r: 6.25 }),
        h('path', { d: 'M8 7.5v3.5' }),
        h('path', { d: 'M8 4.5v.01' }))

    /** Host-copied styles: switch row, hit target, info button, tooltip bubble. */
    const CSS = `
.dsh-memory-row{position:relative;display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:34px;padding:0 8px;border-radius:var(--dsw-radius-md);color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}
.dsh-memory-label{display:inline-flex;align-items:center;gap:4px;min-width:0}
.dsh-memory-info{position:relative;z-index:1;flex:none;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;border:none;border-radius:999px;background:transparent;color:var(--dsw-alias-label-caption);cursor:pointer;anchor-name:${ANCHOR_NAME}}
.dsh-memory-info:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
@media (hover:hover){.dsh-memory-info:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}
.dsh-memory-switch{box-sizing:border-box;position:relative;flex:0 0 auto;width:36px;height:20px;padding:2px;border:0;border-radius:999px;corner-shape:round;background:var(--dsw-alias-border-l3);cursor:pointer}
.dsh-memory-row .dsh-memory-switch{position:static}
.dsh-memory-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary)}
.dsh-memory-switch:disabled{cursor:default;opacity:.5}
.dsh-memory-switch:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.dsh-memory-thumb{display:block;width:16px;height:16px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-label-primary-foreground);transition:transform .12s ease}
.dsh-memory-switch[aria-checked="false"] .dsh-memory-thumb{background:var(--dsw-alias-switch-thumb)}
.dsh-memory-switch[aria-checked="true"] .dsh-memory-thumb{transform:translate(16px)}
.dsh-memory-switch::after{content:'';position:absolute;inset:0;border-radius:var(--dsw-radius-md)}
.dsh-memory-row:has(.dsh-memory-switch:focus-visible){background:var(--dsw-alias-interactive-bg-hover)}
@media (hover:hover){.dsh-memory-row:has(.dsh-memory-switch:not(:disabled)):hover{background:var(--dsw-alias-interactive-bg-hover)}}
.dsh-memory-tip{position:fixed;position-anchor:${ANCHOR_NAME};bottom:calc(anchor(top) - 6px);left:max(12px,calc(anchor(left) - 10px));top:auto;right:auto;width:max-content;max-width:min(300px,calc(100vw - 24px));z-index:1150;box-sizing:border-box;display:inline-flex;padding:3px 7px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-tooltip-bg);color:var(--dsw-alias-tooltip-label);font-size:13px;line-height:20px;white-space:pre-line;overflow-wrap:break-word;pointer-events:none;animation:dsh-memory-tip-in .15s ease}
.dsh-memory-tip[data-pinned]{pointer-events:auto}
@position-try --dsh-memory-tip-below{top:calc(anchor(bottom) + 6px);bottom:auto}
.dsh-memory-tip{position-try-fallbacks:--dsh-memory-tip-below}
@keyframes dsh-memory-tip-in{0%{opacity:0}}
`

    /** The ⓘ button with its tooltip: hover delay, focus, click-pin, Escape/outside close. */
    function InfoButton({ label, text, t }) {
      const [pinned, setPinned] = useState(false)
      const [hovered, setHovered] = useState(false)
      const timer = useRef(null)
      const buttonRef = useRef(null)
      const bubbleRef = useRef(null)
      const tooltipId = useId()
      const open = pinned || hovered

      const clearTimer = () => {
        if (timer.current !== null) {
          clearTimeout(timer.current)
          timer.current = null
        }
      }
      useEffect(() => clearTimer, [])

      useEffect(() => {
        if (!pinned) return undefined
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          setPinned(false)
        }
        const onPointer = (event) => {
          const target = event.target
          if (bubbleRef.current?.contains(target) || buttonRef.current?.contains(target)) return
          setPinned(false)
        }
        document.addEventListener('keydown', onKey, true)
        document.addEventListener('pointerdown', onPointer, true)
        return () => {
          document.removeEventListener('keydown', onKey, true)
          document.removeEventListener('pointerdown', onPointer, true)
        }
      }, [pinned])

      const startHover = () => {
        clearTimer()
        timer.current = setTimeout(() => {
          timer.current = null
          setHovered(true)
        }, 300)
      }

      const button = h('button', {
        type: 'button',
        ref: buttonRef,
        className: 'dsh-memory-info',
        'aria-label': t('infoLabel'),
        'aria-describedby': open ? tooltipId : undefined,
        onPointerEnter: (event) => {
          if (event.pointerType === 'mouse' && !window.matchMedia('(any-hover: hover)').matches) return
          if (event.pointerType === 'touch') return
          startHover()
        },
        onPointerLeave: () => {
          clearTimer()
          setHovered(false)
        },
        onPointerDown: (event) => {
          if (event.pointerType === 'touch' && !pinned) setHovered(false)
        },
        onClick: () => {
          clearTimer()
          setHovered(false)
          setPinned(!pinned)
        },
        onFocus: () => { clearTimer(); setHovered(true) },
        onBlur: () => { clearTimer(); setHovered(false) },
      }, h(InfoIcon))

      return h(React.Fragment, null,
        button,
        open
          ? h('span', {
            ref: bubbleRef,
            id: tooltipId,
            className: 'dsh-memory-tip',
            role: 'tooltip',
            'data-pinned': pinned || undefined,
          }, text)
          : null)
    }

    /** The menu switch row; hidden for subagent sessions and before the view arrives. */
    function MemoryModeToggle(props) {
      const addressedChild = props.useSession(snapshot => snapshot.subagent !== null)
      const listedChild = props.useSessions(state => state.byId[props.sessionId]?.origin === 'subagent')
      const view = props.useProjection(PROJECTION_KEY)
      const [pending, setPending] = useState(false)
      const child = addressedChild || listedChild
      if (child) return null
      if (view === undefined) return null
      const t = props.t
      const checked = view.enabled === true
      const select = (enabled) => {
        setPending(true)
        void Promise.resolve(props.apply(enabled)).then((failure) => {
          if (failure !== null && failure !== undefined) props.reportFailure(t('failed', { message: failure }))
        }, (error) => {
          props.reportFailure(t('failed', { message: error instanceof Error ? error.message : String(error) }))
        }).finally(() => { setPending(false) })
      }
      return h('div', { className: 'dsh-memory-row' },
        h('style', null, CSS),
        h('span', { className: 'dsh-memory-label' },
          h('span', null, t('label')),
          h(InfoButton, { label: t('infoLabel'), text: checked ? t('tooltipOn') : t('tooltipOff'), t })),
        h('button', {
          type: 'button',
          role: 'switch',
          'aria-checked': checked,
          'aria-label': t('label'),
          disabled: pending,
          className: 'dsh-memory-switch',
          onClick: () => { select(!checked) },
        },
          h('span', { className: 'dsh-memory-thumb' })))
    }

    return {
      inject: ['locale', 'remote', 'remote.commands', 'slots'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, dictionaries), 'dsh-memory: dictionaries')
        ctx.inject(['remote', 'remote.commands', 'slots'], (scope) => {
          scope.slots.inject('conversation.input.model.options', () => scope.slots.register({
            name: 'conversation.input.model.options',
            id: 'dsh-memory',
            locale: NS,
            inject: (sessionId) => ({
              // Set the pin through the host /memory command.
              apply: async (enabled) => {
                const line = enabled ? '/memory on' : '/memory off'
                const response = await scope.remote.commands.execute(sessionId, line, [])
                if (!response.ok) return response.error.message
                const execution = response.value
                if (execution === undefined || execution === null) return 'the command did not execute'
                if (execution.result?.kind === 'error') return execution.result.text
                return null
              },
            }),
          }, MemoryModeToggle))
        })
      },
    }
  },
})
