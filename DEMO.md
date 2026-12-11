# Demo video script: about 2 min 30 s

**Setup before recording**
- Deploy to Arc Testnet. Fund two wallets (Buyer, Seller) from the Circle faucet.
- Use two browser windows side by side: left is the Buyer's wallet, right is the Seller's.
- Prepare two files: `logo-final.svg` (the real work) and `preview.png` (watermarked).
- Choose the "2 minutes (demo)" review window. Zoom the browser to 110%.

---

**0:00 – Hook** (home page, seal rotating)
> "Every freelance deal has a standoff: pay first and risk the seller vanishing, or deliver first and risk the buyer taking the file. Unveil removes the standoff. The work stays sealed until the money moves."

**0:15 – The idea** (scroll to the three steps)
> "USDC is locked on Arc. The work is encrypted and stored on Walrus. The key is split in two: half is sealed to the buyer, half is locked on Arc. The seller can only collect the money by revealing their half, in the same transaction."

**0:35 – Buyer creates the commission** (left window, Commission)
- Fill in the seller address, title, brief and **25 USDC**. Click **Lock USDC & create commission**.
- Let the progress modal play: *signature → brief stored on Walrus → USDC locked on Arc*.
> "One signature creates the buyer's private key. Nothing is stored: the same wallet re-creates it anywhere."

**0:55 – Seller seals and delivers** (right window, same job)
- Drop `logo-final.svg` and `preview.png`. Click **Seal & deliver**.
> "The file is encrypted in the browser. Half of the key is sealed to the buyer with ECDH. The ciphertext and the preview go to Walrus, and the hashes are committed on Arc."
- Scroll to **Proof**. Click the Walrus ↗ link for *Sealed work* to show the raw blob is unreadable.

**1:25 – Buyer reviews and accepts** (left window)
- Show the watermarked preview and the countdown. Click **Accept delivery**.
> "Accepting doesn't hand over any money yet. It lets the seller unveil."

**1:40 – Unveil** (right window)
- Click **Unveil & collect**. Show the modal: *re-derive key → matches the lock ✓ → reveal and collect*.
- Point at the balance going up and the timeline completing.
> "One transaction on Arc: the seller is paid and the key half is revealed. Both or neither."

**1:55 – Buyer opens the work** (left window)
- Click **Open the work** → *fetch from Walrus → unseal → decrypt → verify*.
- Pause on **✓ Matches the hash committed at delivery** with the clean logo next to the watermarked preview.

**2:10 – The stranger** (third window or `?dev=stranger`, same job)
- Click **Try to open it as a stranger** → **Sealed.**
> "The key half is public on Arc. The file is public on Walrus. Neither one opens it. Settlement is public; the work stays private."

**2:20 – Close** (show the Arc explorer tx + README table of who can't cheat)
> "Unveil: Walrus holds the work, Arc holds the money, and one transaction swaps them. No middleman."

---

**Fallback if recording without wallets:** run locally and use `?dev=client`, `?dev=freelancer` and `?dev=stranger` in three tabs. Every screen is the same.
