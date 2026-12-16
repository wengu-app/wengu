import type { ReactNode } from "react";

export function PageHead(props: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <header className={`page-head ${props.className ?? ""}`}>
      <div className="page-head-text">
        <h1 className="page-title">{props.title}</h1>
        {props.sub && <p className="page-sub">{props.sub}</p>}
      </div>
      {props.actions && <div className="page-actions">{props.actions}</div>}
    </header>
  );
}
