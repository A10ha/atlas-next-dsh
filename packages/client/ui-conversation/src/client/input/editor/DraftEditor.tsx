/** Stateless text-area presentation over the InputBar's borrowed editor. */
import type { CSSProperties, KeyboardEventHandler, ReactNode, RefObject } from 'react'
import type { LexicalEditor } from 'lexical'
import clsx from 'clsx'
import { HoverCardGroup, ShortcutKeys } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InputState } from '../../contract/input.ts'
import { ComposerContentEditable } from './ComposerContentEditable.tsx'
import { DecoratorPortals } from './DecoratorPortals.tsx'

/** Text-area values and the scrollport reference retained by InputBar. */
export interface DraftEditorProps {
  readonly classNames: Readonly<Record<string, string>>
  readonly editor: LexicalEditor | null
  readonly scrollRef: RefObject<HTMLDivElement>
  readonly editable: boolean
  readonly editorDisabled: boolean
  readonly phase: InputState['phase'] | 'inert'
  readonly placeholderText: string
  readonly ariaLabel: string
  readonly workspaceTrigger: boolean
  readonly workspacePickerOpen: boolean
  readonly onWorkspaceKeyDown: KeyboardEventHandler<HTMLDivElement>
  readonly hint: string | null
  readonly showPlaceholder: boolean
  readonly followUp: { id: string; text: string; keyLabel: string; description: string; accept: () => void } | undefined
}

/**
 * Render the existing scrollport, editable surface, placeholder, and chip portals.
 * @param props - borrowed editor and presentation values; this component owns no Hooks.
 * @returns the existing text-area DOM without an additional wrapper.
 */
export function DraftEditor({
  classNames: css, editor, scrollRef, editable, editorDisabled, phase, placeholderText, ariaLabel,
  workspaceTrigger, workspacePickerOpen, onWorkspaceKeyDown, hint, showPlaceholder, followUp,
}: DraftEditorProps): ReactNode {
  return (
    <div ref={scrollRef} className={css.scroll} data-input-scroll>
      <HoverCardGroup className={css.grow}>
        <ComposerContentEditable
          editor={workspaceTrigger ? null : editor}
          editable={editable}
          className={clsx(css.input, editorDisabled && css.inputDisabled)}
          data-phase={phase}
          aria-disabled={editorDisabled || undefined}
          data-placeholder={placeholderText}
          // The placeholder was the textarea's accessible name; a div's
          // data attribute is not, so the label restores it.
          aria-label={ariaLabel}
          aria-describedby={followUp?.id}
          aria-haspopup={workspaceTrigger ? 'menu' : undefined}
          aria-expanded={workspaceTrigger ? workspacePickerOpen : undefined}
          tabIndex={workspaceTrigger ? 0 : undefined}
          onKeyDown={workspaceTrigger ? onWorkspaceKeyDown : undefined}
          style={hint === null ? undefined : { '--dsh-composer-hint': JSON.stringify(hint) } as CSSProperties}
        />
        {followUp !== undefined ? (
          <div className={clsx(css.placeholder, css.followUp)} data-composer-follow-up>
            <button
              id={followUp.id} type="button" tabIndex={-1} className={css.followUpKey}
              aria-label={followUp.description}
              onMouseDown={(event) => { event.preventDefault() }} onClick={followUp.accept}
            >
              <ShortcutKeys keys={[followUp.keyLabel]} />
            </button>
            <span>{followUp.text}</span>
          </div>
        ) : showPlaceholder && (
          <div aria-hidden className={css.placeholder} data-composer-placeholder>
            {placeholderText}
          </div>
        )}
        <DecoratorPortals editor={workspaceTrigger ? null : editor} />
      </HoverCardGroup>
    </div>
  )
}
