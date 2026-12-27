# Receipt script setup

This script runs in the Google account that gets the receipts. It can read mail but not send or delete it, and it gives the website only the service, amount, date and receipt number.

1. In Supabase, run `supabase/migrations/0054_business_costs.sql`, then `0055_cost_receipts.sql`.
2. Go to <https://script.google.com> signed in to the account that gets the receipts. Click **New project** and name it "Wedding Recon receipts".
3. Click the gear (**Project Settings**) and check **Show "appsscript.json" manifest file in editor**.
4. Back in the editor, replace everything in `appsscript.json` with the file from this folder. Do the same for `Code.gs`. Save both.
5. Pick **setup** in the function menu and click **Run**. Google asks for access. If it says the app is not verified, click **Advanced**, then **Go to Wedding Recon receipts**. That is expected for a script you made yourself.
6. The log shows the receipts it found and a line starting `RECEIPTS_SCRIPT_SECRET`. Copy that value. Treat it like a password.
7. Click **Deploy > New deployment**, choose type **Web app**, set **Execute as: Me** and **Who has access: Anyone**, then **Deploy**. Copy the web app URL, which ends in `/exec`. "Anyone" lets the website reach it; without the password it answers only "denied".
8. In Vercel, add `RECEIPTS_SCRIPT_URL` and `RECEIPTS_SCRIPT_SECRET` to the Production environment, then redeploy.
9. Open `/portal/admin/economics`. It checks for receipts by itself the first time.

**Changing the script later:** paste the new code, save, then **Deploy > Manage deployments > Edit > Version: New version**. That keeps the same URL.

**Turning it off:** in **Manage deployments**, archive the deployment. To remove its Gmail access too, go to <https://myaccount.google.com/connections>.
