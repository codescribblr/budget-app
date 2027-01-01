import fs from 'fs';
import path from 'path';
import { Resend } from 'resend';
import { APP_ICON, APP_NAME } from './branding';
import { escapeHtml } from './notifications/email-message-formatter';

/**
 * Load email template and replace variables. Values are plain text, because people type some of them
 * (a budget's name, their own name). Only one whose name ends in HTML goes in as markup.
 */
export function renderEmailTemplate(
  templateName: string,
  variables: Record<string, string>
): string {
  const templatePath = path.join(process.cwd(), 'email-templates', `${templateName}.html`);
  
  if (!fs.existsSync(templatePath)) {
    throw new Error(`Email template not found: ${templateName}.html`);
  }

  let template = fs.readFileSync(templatePath, 'utf-8');

  // Handle conditional blocks {{ if .VariableName }}...{{ end }}
  // Remove blocks where the variable is empty or undefined
  for (const [key, value] of Object.entries(variables)) {
    const conditionalRegex = new RegExp(
      `\\{\\{\\s*if\\s+\\.${key}\\s*\\}\\}([\\s\\S]*?)\\{\\{\\s*end\\s*\\}\\}`,
      'g'
    );
    
    if (value && value.trim() !== '') {
      // Variable exists and is not empty - keep the content, remove the conditional tags
      template = template.replace(conditionalRegex, '$1');
    } else {
      // Variable is empty or undefined - remove the entire block
      template = template.replace(conditionalRegex, '');
    }
  }

  // Replace variables in format {{ .VariableName }}, all at once so a value is never read as a variable itself
  return template.replace(/\{\{\s*\.(\w+)\s*\}\}/g, (whole, key: string) =>
    !(key in variables) ? whole : key.endsWith('HTML') ? variables[key] : escapeHtml(variables[key]));
}

/** Build the From header using APP_NAME and the address from SMTP_FROM_EMAIL. */
export function getFromEmail(): string {
  const raw = process.env.SMTP_FROM_EMAIL?.trim() || 'onboarding@resend.dev';
  const namedMatch = raw.match(/^(.+?)\s*<([^>]+)>$/);
  const address = (namedMatch ? namedMatch[2] : raw).trim();
  return `${APP_NAME} <${address}>`;
}

/**
 * Send email using Resend email service
 */
export async function sendEmail(
  to: string,
  subject: string,
  html: string
): Promise<void> {
  // Get Resend API key from environment variables
  const apiKey = process.env.SMTP_EMAIL_PASSWORD;

  if (!apiKey) {
    console.error('Missing Resend API key. Please set SMTP_EMAIL_PASSWORD in your environment variables.');
    throw new Error('Email service not configured: Missing API key');
  }

  const fromEmail = getFromEmail();

  const resend = new Resend(apiKey);

  try {
    const { data, error } = await resend.emails.send({
      from: fromEmail,
      to: [to],
      subject,
      html,
    });

    if (error) {
      console.error('Resend API error:', error);
      throw new Error(`Failed to send email: ${error.message}`);
    }

    if (process.env.NODE_ENV === 'development') {
      console.log('📧 Email sent successfully:', data);
    }
  } catch (error: any) {
    console.error('Error sending email via Resend:', error);
    throw error;
  }
}

/**
 * Send invitation email
 */
export async function sendInvitationEmail(
  to: string,
  invitationToken: string,
  accountName: string,
  inviterName: string,
  inviterEmail: string,
  role: 'editor' | 'viewer'
): Promise<void> {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
  const invitationURL = `${baseUrl}/invite/${invitationToken}`;

  const roleDescription = role === 'editor' 
    ? '<strong>Editor</strong> - You can view and edit the budget'
    : '<strong>Viewer</strong> - You can view the budget';

  const html = renderEmailTemplate('invitation', {
    Email: to,
    InvitationURL: invitationURL,
    LogoURL: new URL(APP_ICON, baseUrl).href,
    AccountName: accountName,
    InviterName: inviterName || inviterEmail.split('@')[0],
    RoleHTML: roleDescription,
  });

  await sendEmail(
    to,
    `You've been invited to collaborate on "${accountName}" - ${APP_NAME}`,
    html
  );
}


