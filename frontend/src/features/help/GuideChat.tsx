import { Link } from "react-router-dom";
import UploadPractice from "./UploadPractice";
import { answerFor, topics } from "./guides";
import "./help.css";

type Props = { question: string; admin: boolean; ask: (text: string) => void; onClose: () => void };

export function GuideChat({ question, admin, ask, onClose }: Props) {
  const guide = answerFor(question, admin);
  const guides = topics(admin);
  return <div key={question} className="assistant-log guide-chat" role="log" aria-label="Hướng dẫn sử dụng">
      {question && <button type="button" className="assistant-suggestion" onClick={() => ask("")}>← Các chủ đề</button>}
      {question && <div className="assistant-message assistant-user">{question}</div>}
      <div className="assistant-message">
        {guide ? <>
          <strong>{guide[1]}</strong>
          <ol>{guide.slice(4).map(step => <li key={step}>{step}</li>)}</ol>
          <Link to={guide[3]} onClick={onClose}>Mở {guide[2]} →</Link>
        </> : <p>Chọn một chủ đề để xem hướng dẫn từng bước.</p>}
      </div>
      <UploadPractice />
      {!guide && Array.from(new Set(guides.map(([group]) => group))).map(group =>
        <div key={group}>
          <strong>{group}</strong>
          <div className="assistant-actions">{guides.filter(([category]) => category === group).map(([, title]) =>
            <button type="button" key={title} className="assistant-suggestion" onClick={() => ask(title)}>{title}</button>)}</div>
        </div>)}
  </div>;
}
