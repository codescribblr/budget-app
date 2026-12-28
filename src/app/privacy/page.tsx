import { LegalPage } from "@/components/marketing/legal-page";
import { APP_NAME, PRIVACY_EMAIL } from "@/lib/branding";
import { searchPage } from "@/lib/public-metadata";

export const metadata = searchPage("/privacy", {
  title: `Privacy Policy | ${APP_NAME}`,
  description: `How ${APP_NAME} collects, uses, shares and protects your information when you use the budgeting app.`,
});

const sections = [
  {
    id: "introduction",
    title: "Introduction",
    content: (
      <>
        <p>
          {APP_NAME} ("we", "our", or "us") is committed to protecting your privacy. This Privacy Policy explains how we collect, use, disclose, and safeguard your information when you use our budgeting application.
        </p>
      </>
    ),
  },
  {
    id: "information-we-collect",
    title: "Information We Collect",
    content: (
      <>
        <h3>Personal Information</h3>
        <p>
          When you create an account, we collect:
        </p>
        <ul>
          <li>Email address</li>
          <li>Password (encrypted)</li>
          <li>Account preferences and settings</li>
        </ul>

        <h3>Financial Data</h3>
        <p>
          To provide budgeting services, we collect:
        </p>
        <ul>
          <li>Transaction data you manually enter or import</li>
          <li>Account balances and names</li>
          <li>Budget categories and allocations</li>
          <li>Financial goals and targets</li>
        </ul>

        <h3>Usage Information</h3>
        <p>
          We automatically collect:
        </p>
        <ul>
          <li>Device information (browser type, operating system)</li>
          <li>IP address and location data</li>
          <li>Which pages you open and which tools you use, when, in which budget, and whether you’re on a phone or a desktop</li>
          <li>Error logs and performance data</li>
        </ul>
        <p>
          Our records of the pages and tools you use never include amounts, balances, names, descriptions, searches, notes or messages. If you open an envelope, we record its internal number and not its name. Other members of your budget can’t see these records, and we look at them as totals without names.
        </p>
      </>
    ),
  },
  {
    id: "how-we-use-your-information",
    title: "How We Use Your Information",
    content: (
      <>
        <p>
          We use your information to:
        </p>
        <ul>
          <li>Provide and maintain our budgeting services</li>
          <li>Process your transactions and manage your account</li>
          <li>Send you important updates and notifications</li>
          <li>Improve our application and develop new features</li>
          <li>Provide customer support</li>
          <li>Detect and prevent fraud or security issues</li>
          <li>Comply with legal obligations</li>
        </ul>
      </>
    ),
  },
  {
    id: "data-security",
    title: "Data Security",
    content: (
      <>
        <p>
          We implement industry-standard security measures to protect your data:
        </p>
        <ul>
          <li>All data is encrypted in transit using SSL/TLS</li>
          <li>Passwords are hashed and never stored in plain text</li>
          <li>Data is stored in secure, encrypted databases</li>
          <li>Regular security audits and updates</li>
          <li>Access controls and authentication requirements</li>
        </ul>
      </>
    ),
  },
  {
    id: "data-sharing-and-disclosure",
    title: "Data Sharing and Disclosure",
    content: (
      <>
        <p>
          We do not sell, trade, or rent your personal information to third parties. We may share your information only in the following circumstances:
        </p>
        <ul>
          <li><strong>Service Providers:</strong> With trusted third-party services that help us operate our application (e.g., hosting, payment processing)</li>
          <li><strong>AI Agents You Connect:</strong> When you allow an AI agent (e.g., ChatGPT, Claude, Gemini or Grok) to read a budget, we send it the budget information it asks for, which that company handles under its own privacy policy. You can disconnect it at any time in Settings</li>
          <li><strong>Legal Requirements:</strong> When required by law or to protect our rights and safety</li>
          <li><strong>Business Transfers:</strong> In connection with a merger, acquisition, or sale of assets</li>
        </ul>
      </>
    ),
  },
  {
    id: "your-rights-and-choices",
    title: "Your Rights and Choices",
    content: (
      <>
        <p>
          You have the right to:
        </p>
        <ul>
          <li>Access and download your personal data</li>
          <li>Correct inaccurate or incomplete information</li>
          <li>Delete your account and associated data</li>
          <li>Opt-out of marketing communications</li>
          <li>Turn off our records of the pages and tools you use, in Settings under Privacy. This also deletes the ones we have</li>
          <li>Export your data in a portable format</li>
        </ul>
      </>
    ),
  },
  {
    id: "cookies-and-tracking",
    title: "Cookies and Tracking",
    content: (
      <>
        <p>
          We use cookies and similar tracking technologies to maintain your session, remember your preferences, and analyze usage patterns. You can control cookie settings through your browser preferences.
        </p>
      </>
    ),
  },
  {
    id: "data-retention",
    title: "Data Retention",
    content: (
      <>
        <p>
          We retain your personal information for as long as your account is active or as needed to provide services. If you delete your account, we will delete your data within 30 days, except where we are required to retain it for legal purposes.
        </p>
        <p>
          We delete our records of the pages and tools you use after 13 months, or sooner if you turn them off.
        </p>
      </>
    ),
  },
  {
    id: "childrens-privacy",
    title: "Children's Privacy",
    content: (
      <>
        <p>
          Our service is not intended for children under 13 years of age. We do not knowingly collect personal information from children under 13. If you believe we have collected information from a child under 13, please contact us immediately.
        </p>
      </>
    ),
  },
  {
    id: "international-data-transfers",
    title: "International Data Transfers",
    content: (
      <>
        <p>
          Your information may be transferred to and processed in countries other than your own. We ensure appropriate safeguards are in place to protect your data in accordance with this Privacy Policy.
        </p>
      </>
    ),
  },
  {
    id: "changes-to-this-privacy-policy",
    title: "Changes to This Privacy Policy",
    content: (
      <>
        <p>
          We may update this Privacy Policy from time to time. We will notify you of any changes by posting the new Privacy Policy on this page and updating the "Last updated" date. We encourage you to review this Privacy Policy periodically.
        </p>
      </>
    ),
  },
  {
    id: "contact-us",
    title: "Contact Us",
    content: (
      <>
        <p>
          If you have any questions about this Privacy Policy or our data practices, please contact us at:
        </p>
        <p>
          Email: <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>
        </p>
      </>
    ),
  },
];

export default function PrivacyPage() {
  return <LegalPage privacy sections={sections} />;
}
