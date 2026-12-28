import { useState } from 'react'
import { ArrowRight, LoaderCircle, Search, ShieldCheck } from 'lucide-react'
import type { AssistantResult } from '../../packages/assistant/index.js'
import { api, stamp, url, useLab } from './shared.js'

interface Turn {
  question: string
  result: AssistantResult
  at: number
  useModel: boolean
}

export default function Assistant() {
  const { t, mode, inventory, go, lastSync, updated } = useLab()
  const [question, input] = useState('')
  const [turns, update] = useState<Turn[]>([])
  const [useModel, enable] = useState(false)
  const [pending, busy] = useState(false)
  const [failed, fail] = useState(false)
  const language = t('sv', 'en') as 'sv' | 'en'
  const variable = inventory.variables[0]?.name
  const examples = [
    t('Finns det konflikter?', 'Are there conflicts?'),
    t('Vilka enheter saknar referenser?', 'Which devices are unreferenced?'),
    t('Finns det batteriproblem?', 'Are there battery issues?'),
  ]
  if (variable) examples.push(t('Vilka Flows använder ', 'Which Flows use ') + variable + '?')
  const ask = async () => {
    if (pending || !question.trim()) return
    fail(false)
    busy(true)
    try {
      const result = await api<AssistantResult>(url(mode, 'assistant'), {
        question: question.trim(),
        language,
        useModel,
      })
      update((history) => [{ question, result, at: updated, useModel }, ...history].slice(0, 8))
      input('')
    } catch {
      fail(true)
    } finally {
      busy(false)
    }
  }
  return (
    <div className="stack">
      <form
        className="panel pad stack"
        onSubmit={(e) => {
          e.preventDefault()
          void ask()
        }}
      >
        <div className="row">
          <ShieldCheck className="green" />
          <h2>{t('Sök i installationen', 'Search the installation')}</h2>
          <small className="end">
            {mode === 'demo' ? t('Syntetiska data', 'Synthetic data') : 'Homey Pro'} · {stamp(lastSync)}
          </small>
        </div>
        <p>
          {t(
            'Lokal sökning i aktuella Flows, enheter och de senaste händelserna. Använd resursens namn. Varje fråga behandlas separat.',
            'Local search of current Flows, devices and recent events. Use the resource name. Each question is independent.',
          )}
        </p>
        <div className="row">
          {examples.map((example) => (
            <button
              key={example}
              disabled={pending}
              className="btn"
              type="button"
              onClick={() => input(example)}
            >
              {example}
            </button>
          ))}
        </div>
        <label className="stack" style={{ gap: 6 }}>
          {t('Din fråga', 'Your question')}
          <input
            required
            maxLength={500}
            placeholder={t(
              'Fråga om en enhet, ett Flow eller en variabel',
              'Ask about a device, Flow or variable',
            )}
            value={question}
            disabled={pending}
            onChange={(e) => input(e.target.value)}
          />
        </label>
        <div className="row">
          <label>
            <input type="checkbox" checked={useModel} disabled={pending} onChange={() => enable(!useModel)} />{' '}
            {t('Be lokal Ollama om ett förslag', 'Ask local Ollama for a suggestion')}
          </label>
          <button className="btn primary end" disabled={pending || !question.trim()}>
            {pending ? <LoaderCircle /> : <Search />}
            {pending ? t('Söker…', 'Searching…') : t('Sök svar', 'Find answers')}
          </button>
        </div>
        {useModel && (
          <small>
            {t(
              'Kräver OLLAMA_MODEL på servern. Bara frågekategori, språk och antal träffar skickas till den lokala modellen.',
              'Requires OLLAMA_MODEL on the server. Only question category, language and match count go to the local model.',
            )}
          </small>
        )}
        {failed && (
          <p role="alert" className="red">
            {t('Sökningen misslyckades. Försök igen om en stund.', 'Search failed. Retry in a moment.')}
          </p>
        )}
      </form>
      {turns.length > 0 && (
        <div className="row">
          <h2>{t('Lokala svar', 'Local answers')}</h2>
          <button className="btn end" onClick={() => update([])}>
            {t('Rensa svar', 'Clear answers')}
          </button>
        </div>
      )}
      {turns.map(({ question, result, at, useModel }, i) => (
        <section className="panel pad stack" key={i} style={{ overflowWrap: 'anywhere' }}>
          <small>
            {question} · {stamp(at)} · {mode}
          </small>
          <h2>{result.summary}</h2>
          <p>{result.caveat}</p>
          {result.evidence.length ? (
            <>
              <small>
                {t('Underlag', 'Evidence')} · {result.evidence.length} / {result.total}
              </small>
              <div className="details">
                {result.evidence.map((e, j) => (
                  <button
                    type="button"
                    key={j}
                    onClick={() => go(e.page, e.focus)}
                    style={{ paddingInline: 0 }}
                  >
                    <span>
                      <strong style={{ color: 'var(--text)' }}>{e.title}</strong>
                      <br />
                      {e.detail}
                      {e.at ? ' · ' + stamp(e.at) : ''}
                    </span>
                    <ArrowRight className="blue" />
                  </button>
                ))}
              </div>
            </>
          ) : (
            <small>{t('Inga matchande källor.', 'No matching sources.')}</small>
          )}
          {useModel &&
            (result.modelStatus === 'generated' ? (
              <div className="stack">
                <h3 className="purple">
                  {t('Ollama · ej verifierat förslag', 'Ollama · unverified suggestion')}
                </h3>
                <p>{result.interpretation}</p>
              </div>
            ) : (
              <small className="amber">
                {result.modelStatus === 'disabled'
                  ? t('Ollama är inte konfigurerad.', 'Ollama is not configured.')
                  : t('Ollama är inte tillgänglig.', 'Ollama unavailable.')}
              </small>
            ))}
        </section>
      ))}
    </div>
  )
}
