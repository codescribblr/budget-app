import { NextResponse } from 'next/server';
import Stripe from 'stripe';
import { getStripe, getStripeWebhookSecret } from '@/lib/stripe';
import { handlePlanEvent } from './plan-events';

export async function POST(request: Request) {
  const body = await request.text();
  const signature = request.headers.get('stripe-signature');

  // Reject requests without signature header
  if (!signature) {
    console.error('❌ Webhook rejected: Missing stripe-signature header');
    return NextResponse.json({ error: 'Missing signature' }, { status: 401 });
  }

  let stripe: Stripe;
  let webhookSecret: string;

  try {
    stripe = getStripe();
    webhookSecret = getStripeWebhookSecret();
  } catch (error: any) {
    console.error('❌ Stripe webhook misconfigured:', error.message);
    return NextResponse.json({ error: 'Webhook not configured' }, { status: 500 });
  }

  let event: Stripe.Event;

  try {
    // This verifies:
    // 1. Signature is valid (proves request is from Stripe)
    // 2. Body hasn't been tampered with
    // 3. Timestamp is recent (prevents replay attacks)
    event = stripe.webhooks.constructEvent(body, signature, webhookSecret);
  } catch (err: any) {
    // SDK verification errors can include the submitted payload. Do not log it.
    console.error('❌ Webhook signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  try {
    await handlePlanEvent(event, stripe);
    return NextResponse.json({ received: true });
  } catch (error: any) {
    console.error('Error processing webhook:', error);
    return NextResponse.json(
      { error: 'Webhook processing failed' },
      { status: 500 }
    );
  }
}
