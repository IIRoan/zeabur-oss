# Our Zeabur

The branch `updates` is an official release of Zeabur with our commits on top:

1. The page Cluster > Updates. It shows the installed versions of Zeabur and its components, what the newer versions contain, and a prompt with which an agent updates them. Of the servers it only updates those with Kairos. Zeabur has no plugins, so the page is a part of its interface, in `web/src/routes/cluster/updates*`.
2. This directory and the workflow [Our Zeabur](../.github/workflows/our-zeabur.yml).

`main` is official code and one file of ours, the workflow [New release](https://github.com/IIRoan/zeabur-oss/blob/main/.github/workflows/new-release.yml). `updates-page-next` has the page for the next series of Zeabur, while that is not released.

## The image

Each push to `updates` starts the workflow:

1. It builds the image (`Containerfile`) and runs the tests of the page. Only the program is ours; the rest is the official image.
2. It changes an official Zeabur to ours in a new K3s cluster, and checks that the page is there (`test.sh`).
3. It uploads the image to a private package. Where it is installed is not a matter of this repository.

## A new release

The workflow New release looks for one once a day. It merges the release into `main`, and puts our commits on top of it here, which starts the build. If the page of the last release does not fit, it takes the one of `updates-page-next`. It reads the releases of Zeabur and never writes there.

## If it fails

- **"does not fit"**: the release has changed the same lines as our page, in the named files. Rebase our commits onto the release by hand and push them to `updates`.
- **Nothing runs any more**: GitHub stops the schedule of a public repository after 60 days without a commit. "Enable workflow" on its page starts it again.
- **An error of TypeScript in `updates.tsx` or a file it names**: the release has changed something which the page uses.
- **A failed test in `updates.test.ts`**: the page or its prompt is not what the test describes. The log shows the difference.
- **"can't upload the image"**: the package has to allow this repository, in its settings under "Manage Actions access", with the role Write.
