import type { Metadata } from 'next';
import LegalPage from '@/components/LegalPage';

export const metadata: Metadata = { title: 'Terms · Foresome' };

export default function Terms() {
  return (
    <LegalPage title="Terms of use" updated="December 1, 2026">
      <p>By using Foresome you agree to these terms. If you don’t agree, please don’t use it. Questions: <strong>support@foresomes.net</strong>.</p>

      <h2>What Foresome is</h2>
      <p>Foresome is a planning tool. It helps a group plan where and when, a place to stay and rounds of golf, shows each person an estimated cost, and keeps score on the trip. <strong>Foresome doesn’t book travel.</strong> Flights, lodging, cars and tee times are booked directly with the airline, rental site, hotel or golf course, under their terms and prices.</p>

      <h2>Trip Pass</h2>
      <ul>
        <li>Planning a trip is free. The <strong>Trip Pass</strong> is a one-time payment for one trip that unlocks extra features (such as scoring every round, side games, the one-pager and the recap) for everyone on that trip. It isn’t a subscription and doesn’t renew.</li>
        <li>Payments are processed by <strong>Stripe</strong>; we never see or store your card number. The price is shown before you pay and may include sales tax where required.</li>
        <li><strong>Refunds:</strong> if you’re not happy, email support@foresomes.net within 30 days of paying and we’ll refund the pass.</li>
        <li>We may change which features are in the pass or its price for future purchases; a pass you’ve bought keeps what it unlocked for that trip.</li>
        <li>Side-game amounts and Settle up show what people owe each other. Foresome doesn’t move money between people, and any bets are between you and your group, where they’re legal.</li>
      </ul>

      <h2>Package quotes and partners</h2>
      <p>If an organizer asks for a package quote, we send the details they confirm to an independent golf travel company. That company sets its own prices and terms, and any booking is between you and them. We may be paid a referral fee by them; it doesn’t change your price. Some links to booking sites may also earn us a commission at no cost to you.</p>

      <h2>Prices and information are estimates</h2>
      <p>Flight prices, greens fees (including ranges other groups entered), weather, course lists and airport suggestions come from third parties or other users and can be wrong or out of date. Always confirm prices, availability and details with the seller before you book or pay. Cost splits in the app are estimates for planning; how your group actually pays is up to you.</p>

      <h2>Your account and trips</h2>
      <ul>
        <li>Keep your sign-in codes and invite links to yourself; anyone with a trip’s invite link can join it.</li>
        <li>Trip organizers set the place and dates, lock decisions, remove people and delete the trip.</li>
        <li>You’re responsible for what you add, including links and prices. Don’t add anything illegal, abusive, or that you don’t have the right to share.</li>
      </ul>

      <h2>Fair use</h2>
      <p>Don’t misuse Foresome: no spamming, automated scraping, attempts to access other people’s trips, or interfering with the service. We may limit or remove access for misuse.</p>

      <h2>Availability</h2>
      <p>Foresome is provided “as is.” We work to keep it running and accurate but can’t promise it will always be available or error-free, and we may change or discontinue features.</p>

      <h2>Limitation of liability</h2>
      <p>To the extent the law allows, Foresome isn’t liable for losses from relying on information in the app, from bookings made with third parties, or from the service being unavailable.</p>

      <h2>Changes</h2>
      <p>We may update these terms. If changes are significant, we’ll update the date above and let account holders know. Continuing to use Foresome after that means you accept the updated terms.</p>
    </LegalPage>
  );
}
