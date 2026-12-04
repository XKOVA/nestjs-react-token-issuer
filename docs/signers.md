# Signer Boundaries

Console operators, API keys, staff, members, Safe owners and holder wallets are separate authorities. In the preview, approvals are labeled simulations and produce no signature, private key or upstream proof.

The staff and holder apps never hold signing keys. Staff wallet setup, owner signatures and holder transfer signatures happen on the XKOVA-hosted signing page.

A real integration binds the provider issuer and subject and the granted resources, fixes the chain, domain, Safe, nonce, target, value, calldata and owner set, and checks the current owners before submission. A role, governance approval, redirect or signing URL does not replace a valid signature. A submitted or mined-but-failed operation is not settlement.

Not tested: contract wallets, and hardware, phone or password-manager signing.

For holder transfers, the holder signs for their own balance; issuer staff never act as Alice. No private signing material is stored or shipped. Public tests use test doubles and fixture state; real signatures and device behavior need the [optional live checks](optional-live-testing.md) on reviewed code.
