# Campaign visits

A visit starts on the first marketing or signup page a browser opens. Jarback uses a random first-party cookie for 30 minutes. Reloads, more pages and repeated signup attempts during that time count once. Two people sharing a browser can count as one visit. A person using two browsers can count twice.

- **Signup started** means the visitor opened the signup form.
- **Confirmed** means Jarback verified a newly created account in the same browser during that visit. Email confirmation, Google signup and invitation signup all qualify. An existing login does not count.
- **Untagged** means the link lacked that tag. **Other** means the tag wasn't recognized.

Campaigns can miss signups when people block cookies, change browsers, confirm email after 30 minutes or lose connectivity. A visit measures a page opening in a browser, which can include automated visits. Count signups across the whole app from auth records.

## Creating a link

Use the campaign link builder in Admin. For example, `/features?utm_source=google&utm_medium=cpc&utm_campaign=new-year-2027` records a Google campaign. A campaign can use an approved name with an optional number from one to four digits. Use a code such as `campaign-42` for a new campaign. Keep your own list of what those codes mean.

The allowed pages and tags are in [campaigns.ts](../src/lib/growth/campaigns.ts) and [migration 207](../migrations/207_campaign_visits.sql). Update the database constraints in a new migration when adding labels. The browser sends only approved codes, and the endpoint validates them again. It ignores search terms and never collects full URLs, referral addresses, IP addresses or signup form values. Only the service role can record or confirm visits. A linked visit is deleted when its login is deleted.
