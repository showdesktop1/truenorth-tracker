# truenorth-tracker
## How the data is updated

The site is published by the workflow in `.github/workflows/site.yml`. Each run:

1. downloads the data that is already live on the site (`collector/fetchlive.js`),
2. adds the newest blocks (`collector/update.js`),
3. reads the pool websites if they have not been read in the last 10 minutes,
4. publishes the whole site again as a GitHub Pages artifact, only when something changed.

Nothing is committed back to the repository for each update. The `data/` folder in the repository is only the starting copy used when the live site cannot be reached.

One-time setup: in the repository, open Settings, then Pages, and set Source to **GitHub Actions**.

### Updating every minute or two

GitHub's own timer is unreliable, so the workflow also starts when something outside GitHub calls it. With a free timer service such as cron-job.org, make a job that runs every 1 to 2 minutes and sends:

- Address: `https://api.github.com/repos/showdesktop1/truenorth-tracker/actions/workflows/site.yml/dispatches`
- Method: POST
- Headers: `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`
- Body: `{"ref":"main"}`

The token is a fine-grained personal access token limited to this repository with the **Actions: Read and write** permission. Runs that find nothing new publish nothing.
