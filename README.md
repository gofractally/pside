# PsiDE

Build and test Psibase apps in Home. This repository contains the [editor](ui), [client plugin](client-plugin), [terminal view](cli-view), [project templates](templates) and [test chain](test-chain). PsiDE can build its own release using the SDK identified by `pside.lock`. The compiler tools and dependency archives come from that SDK.

## Using PsiDE

- [Start a project, test it and publish to the App Store](https://github.com/gofractally/psibase/blob/8874727ab8c0ba5925a73fbfea8ea48741cbd26e/packages/user/PsiDE/ide/README.md)
- [Keep a local repository in Git](https://github.com/gofractally/git)
- [Connect a GitHub account](https://github.com/gofractally/github)
- [Work with branches and history](https://github.com/gofractally/psibase/blob/8874727ab8c0ba5925a73fbfea8ea48741cbd26e/packages/user/PsiDE/ide/GITHUB.md)
- [Use the project agent](https://github.com/gofractally/psibase/blob/8874727ab8c0ba5925a73fbfea8ea48741cbd26e/packages/user/PsiDE/ide/AI-assistant.md)
- [Test against a sandbox chain](https://github.com/gofractally/psibase/blob/8874727ab8c0ba5925a73fbfea8ea48741cbd26e/packages/user/PsiDE/test-chain/README.md)

## Build and verify PsiDE

In Home, open PsiDE and choose **Open from GitHub**. Allow read access to **gofractally/pside**, select **main**, then choose **Open as new project** and **Build**. The App Store Developer tab shows the published snapshot. Check its tree against your checkout before comparing releases. Choose **Verify** in PsiDE to rebuild the published bundle from its included sources.

For a terminal build, set `SDK` to the [matching PsiSDK directory](https://github.com/gofractally/psibase/blob/8874727ab8c0ba5925a73fbfea8ea48741cbd26e/packages/user/PsiDE/ide/SOURCE.md) outside the checkout. Run these commands from a new directory with Node.js 22.13 or later available.

```sh
git clone https://github.com/gofractally/pside.git
git -C pside rev-parse 'HEAD^{tree}'
"$SDK/bin/clpsi" pside build pside --clean --sdk "$SDK" --out pside-release
"$SDK/bin/clpsi" pside verify pside-release --sdk "$SDK" --report json
```

The build includes the source files, release metadata and generated artifacts. The verification report covers the local bundle. Compare its bundle digest with the digest of the downloaded App Store version to check the deployment. A change to documentation also changes the bundle digest.
