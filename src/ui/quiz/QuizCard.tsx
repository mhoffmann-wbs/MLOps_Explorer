import { useState } from 'react'
import type { Quiz } from '../../content/quizzes'
import { Prose } from './Prose'
import './quiz.css'

export function QuizCard({ quiz }: { quiz: Quiz }) {
  const [picked, setPicked] = useState<number | null>(null)
  const answered = picked !== null
  return (
    <div className="quiz">
      <p className="quiz-q">
        {quiz.verified && (
          <span className="chip quiz-badge" title="This scenario was run in the simulation to check the answer">
            predict
          </span>
        )}
        <Prose text={quiz.question} />
      </p>
      <ol className="quiz-choices">
        {quiz.choices.map((c, i) => (
          <li key={i}>
            <button
              className={'quiz-choice' + (answered && i === quiz.answer ? ' right' : '') + (picked === i && i !== quiz.answer ? ' wrong' : '')}
              disabled={answered}
              aria-pressed={picked === i}
              onClick={() => setPicked(i)}
            >
              <span className="quiz-letter">{String.fromCharCode(65 + i)}</span>
              <span>
                <Prose text={c} />
              </span>
            </button>
          </li>
        ))}
      </ol>
      {answered && (
        <p className={'quiz-explain ' + (picked === quiz.answer ? 'right' : 'wrong')} role="status">
          <b>{picked === quiz.answer ? 'Right!' : 'Not quite.'}</b> <Prose text={quiz.explain} />{' '}
          <button className="link-btn" onClick={() => setPicked(null)}>
            Try again
          </button>
        </p>
      )}
    </div>
  )
}
