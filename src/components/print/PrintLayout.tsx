import type { ReactNode } from "react";
import { Printer } from "lucide-react";
import { useBusinessSettings } from "../../services/settings";
import { Button } from "../ui/button";

// Shared branded layout for browser-printed documents (ADR-17): the recipe book
// and the kitchen menu. The header sits in a table header group, which Chrome and
// Safari repeat on every printed page; page numbers come from the @page rules in
// globals.css where the browser supports them. Users print or "Save as PDF" from
// the browser.
export function PrintLayout({
  title,
  subtitle,
  runningLine,
  toolbar,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  // One line under the header of every page after the first.
  runningLine?: string;
  // More actions beside Print.
  toolbar?: ReactNode;
  children: ReactNode;
}) {
  // The company profile from business settings.
  const { company } = useBusinessSettings();
  const header = (
    <header className="print-header">
      {company.logo && (
        <img
          className="print-logo"
          src={company.logo}
          alt={`${company.name} logo`}
        />
      )}
      <div>
        <strong>{company.name}</strong>
        {company.salesContact && <span>{company.salesContact}</span>}
        {company.website && <span>{company.website}</span>}
      </div>
      <div className="print-title">
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
    </header>
  );
  return (
    <div className="print-document theme-light">
      <div className="print-toolbar">
        <Button onClick={() => window.print()}>
          <Printer size={16} />
          Print or save as PDF
        </Button>
        {toolbar}
      </div>
      <table className={runningLine ? "print-page print-page--running" : "print-page"}>
        <thead>
          <tr>
            <td>
              {header}
              {runningLine && <p className="print-running-line" data-running-line>{runningLine}</p>}
            </td>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="print-body">
              {/* The header group is the same on every page, so on the first one the
                  body covers the line: the same words, clear on paper white. */}
              {runningLine && <p className="print-running-line print-running-line--cover" aria-hidden>{runningLine}</p>}
              {children}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
