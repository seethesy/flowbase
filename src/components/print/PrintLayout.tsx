import type { ReactNode } from "react";
import { Printer } from "lucide-react";
import { useBusinessSettings } from "../../services/settings";
import { Button } from "../ui/button";

// The buttons above a printable document: Print, then the document's own.
export function PrintToolbar({ children }: { children?: ReactNode }) {
  return (
    <div className="print-toolbar">
      <Button onClick={() => window.print()}>
        <Printer size={16} />
        Print or save as PDF
      </Button>
      {children}
    </div>
  );
}

// Shared branded layout for browser-printed documents (ADR-17): the recipe book
// and the kitchen card. The header sits in a table header group, which Chrome and
// Safari repeat on every printed page; page numbers come from the @page rules in
// globals.css where the browser supports them. Users print or "Save as PDF" from
// the browser.
export function PrintLayout({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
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
      <PrintToolbar />
      <table className="print-page">
        <thead>
          <tr>
            <td>{header}</td>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="print-body">{children}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
