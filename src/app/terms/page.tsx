import { LegalPage } from "@/components/marketing/legal-page";
import { APP_NAME, SUPPORT_EMAIL } from "@/lib/branding";

export const metadata = {
  alternates: { canonical: "/terms" },
  title: `Terms of Service | ${APP_NAME}`,
};

// Shown as "Last updated". Change this date whenever the wording below changes,
// including the app name or contact email from branding.ts, but not for styling or metadata.
const UPDATED = "2026-12-12";

const sections = [
  {
    id: "agreement-to-terms",
    title: "Agreement to Terms",
    content: (
      <>
        <p>
          By accessing or using {APP_NAME}, you agree to be bound by these Terms of Service and all applicable laws and regulations. If you do not agree with any of these terms, you are prohibited from using this service.
        </p>
      </>
    ),
  },
  {
    id: "use-license",
    title: "Use License",
    content: (
      <>
        <p>
          Permission is granted to use {APP_NAME} for personal, non-commercial budgeting and financial management purposes. This license shall automatically terminate if you violate any of these restrictions.
        </p>
        <p>
          You may not:
        </p>
        <ul>
          <li>Modify or copy the application materials</li>
          <li>Use the materials for any commercial purpose</li>
          <li>Attempt to reverse engineer any software contained in {APP_NAME}</li>
          <li>Remove any copyright or proprietary notations</li>
          <li>Transfer the materials to another person or "mirror" the materials on any other server</li>
        </ul>
      </>
    ),
  },
  {
    id: "account-registration",
    title: "Account Registration",
    content: (
      <>
        <p>
          To use {APP_NAME}, you must:
        </p>
        <ul>
          <li>Be at least 13 years of age</li>
          <li>Provide accurate and complete registration information</li>
          <li>Maintain the security of your account credentials</li>
          <li>Promptly update your account information if it changes</li>
          <li>Accept responsibility for all activities under your account</li>
        </ul>
        <p>
          You are responsible for maintaining the confidentiality of your password and account. You agree to notify us immediately of any unauthorized use of your account.
        </p>
      </>
    ),
  },
  {
    id: "subscription-and-billing",
    title: "Subscription and Billing",
    content: (
      <>
        <h3>Free Trial</h3>
        <p>
          Premium subscriptions include a 60-day free trial. You will not be charged during the trial period. After the trial ends, your subscription will automatically renew annually at $100/year unless you cancel before the trial period ends.
        </p>

        <h3>Subscription Fees</h3>
        <p>
          Premium subscriptions are billed annually at $100/year ($8.33/month). All fees are in USD and are non-refundable except as required by law. We reserve the right to change our pricing with 30 days notice.
        </p>

        <h3>Cancellation</h3>
        <p>
          You may cancel your subscription at any time through your account settings. Cancellation will take effect at the end of your current billing period. You will retain access to premium features until the end of the paid period.
        </p>

        <h3>Payment Processing</h3>
        <p>
          Payments are processed securely through Stripe. We do not store your credit card information. By providing payment information, you authorize us to charge the applicable fees to your payment method.
        </p>
      </>
    ),
  },
  {
    id: "user-content-and-data",
    title: "User Content and Data",
    content: (
      <>
        <p>
          You retain all rights to the financial data and information you enter into {APP_NAME}. By using our service, you grant us a license to:
        </p>
        <ul>
          <li>Store and process your data to provide the service</li>
          <li>Create backups of your data for security purposes</li>
          <li>Use aggregated, anonymized data for analytics and improvements</li>
        </ul>
        <p>
          You are responsible for the accuracy of the information you provide and for maintaining backups of your important data.
        </p>
      </>
    ),
  },
  {
    id: "prohibited-uses",
    title: "Prohibited Uses",
    content: (
      <>
        <p>
          You agree not to use {APP_NAME}:
        </p>
        <ul>
          <li>For any unlawful purpose or to violate any laws</li>
          <li>To transmit any harmful code, viruses, or malware</li>
          <li>To harass, abuse, or harm another person</li>
          <li>To impersonate or attempt to impersonate another user</li>
          <li>To interfere with or disrupt the service or servers</li>
          <li>To attempt to gain unauthorized access to any part of the service</li>
          <li>To use automated systems to access the service without permission</li>
        </ul>
      </>
    ),
  },
  {
    id: "disclaimer-of-warranties",
    title: "Disclaimer of Warranties",
    content: (
      <>
        <p>
          {APP_NAME} is provided "as is" without warranties of any kind, either express or implied. We do not warrant that the service will be uninterrupted, secure, or error-free. We do not provide financial advice, and the application should not be used as a substitute for professional financial guidance.
        </p>
      </>
    ),
  },
  {
    id: "limitation-of-liability",
    title: "Limitation of Liability",
    content: (
      <>
        <p>
          In no event shall {APP_NAME} or its suppliers be liable for any damages (including, without limitation, damages for loss of data or profit, or due to business interruption) arising out of the use or inability to use {APP_NAME}, even if we have been notified of the possibility of such damage.
        </p>
      </>
    ),
  },
  {
    id: "indemnification",
    title: "Indemnification",
    content: (
      <>
        <p>
          You agree to indemnify and hold harmless {APP_NAME} and its affiliates from any claims, damages, losses, liabilities, and expenses (including legal fees) arising from your use of the service or violation of these Terms.
        </p>
      </>
    ),
  },
  {
    id: "termination",
    title: "Termination",
    content: (
      <>
        <p>
          We reserve the right to terminate or suspend your account and access to the service at our sole discretion, without notice, for conduct that we believe violates these Terms or is harmful to other users, us, or third parties, or for any other reason.
        </p>
      </>
    ),
  },
  {
    id: "changes-to-terms",
    title: "Changes to Terms",
    content: (
      <>
        <p>
          We reserve the right to modify these Terms at any time. We will notify users of any material changes by posting the new Terms on this page and updating the "Last updated" date. Your continued use of the service after changes constitutes acceptance of the new Terms.
        </p>
      </>
    ),
  },
  {
    id: "governing-law",
    title: "Governing Law",
    content: (
      <>
        <p>
          These Terms shall be governed by and construed in accordance with the laws of the United States, without regard to its conflict of law provisions. Any disputes arising from these Terms or your use of the service shall be resolved in the courts of the United States.
        </p>
      </>
    ),
  },
  {
    id: "severability",
    title: "Severability",
    content: (
      <>
        <p>
          If any provision of these Terms is found to be unenforceable or invalid, that provision shall be limited or eliminated to the minimum extent necessary so that these Terms shall otherwise remain in full force and effect.
        </p>
      </>
    ),
  },
  {
    id: "entire-agreement",
    title: "Entire Agreement",
    content: (
      <>
        <p>
          These Terms constitute the entire agreement between you and {APP_NAME} regarding the use of the service and supersede all prior agreements and understandings.
        </p>
      </>
    ),
  },
  {
    id: "contact-information",
    title: "Contact Information",
    content: (
      <>
        <p>
          If you have any questions about these Terms of Service, please contact us at:
        </p>
        <p>
          Email: <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
        </p>
      </>
    ),
  },
];

export default function TermsPage() {
  return <LegalPage updated={UPDATED} sections={sections} />;
}
