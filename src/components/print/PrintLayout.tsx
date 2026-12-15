import type { ReactNode } from "react";
import { Printer } from "lucide-react";
import { useBusinessSettings } from "../../services/settings";
import { Button } from "../ui/button";

// Shared branded layout for browser-printed documents (ADR-17): the
// recipe book, the kitchen menu and the BEO. The header sits in a table header
// group, which Chrome and Safari repeat on every printed page, unless
// headerOnce puts it above the table, on page 1 only (the BEO); page
// numbers come from the @page rules in globals.css where the browser supports
// them. Users print or "Save as PDF" from the browser.
export function PrintLayout({
  title,
  subtitle,
  footer,
  toolbar,
  headerOnce = false,
  children,
}: {
  title: string;
  subtitle?: string;
  // The header on the first page only; pages 2+ start with the content.
  headerOnce?: boolean;
  // More actions beside Print (the BEO's Download menu).
  toolbar?: ReactNode;
  // Repeated at the bottom of every printed page (a table footer group), e.g. the
  // BEO's status and print time.
  footer?: ReactNode;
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
      {headerOnce && header}
      <table className="print-page">
        {!headerOnce && (
          <thead>
            <tr>
              <td>{header}</td>
            </tr>
          </thead>
        )}
        <tbody>
          <tr>
            <td className="print-body">{children}</td>
          </tr>
        </tbody>
        {footer && (
          <tfoot>
            <tr>
              <td>
                <footer className="print-footer">{footer}</footer>
              </td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
