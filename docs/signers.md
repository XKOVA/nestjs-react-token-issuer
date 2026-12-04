# Authority and signer boundaries

Console operators, API principals, application staff, members, Safe owners and holder wallets are distinct authorities. In preview, approvals are labeled simulations and produce no cryptographic signature, private key or genuine upstream proof.

The workforce and holder sandboxes never hold signing keys: staff wallet setup, owner signatures and holder transfer signatures happen on the XKOVA-hosted signing page.

A real integration must bind the exact provider issuer/subject and authorized resource scope, freeze the exact chain/domain/Safe/nonce/target/value/calldata and owner set, and verify current independent owners before submission. A role, governance approval, redirect or signing URL cannot replace a valid signature. A submitted or mined-but-failed operation is not confirmed settlement. Contract-wallet and hardware/phone/password-manager behavior remain untested.

For holder transfers, the holder signs for their own balance; issuer staff never impersonates Alice. For member payments, request approval and fresh authorization/signing remain separate. No private signing material is stored or shipped. Public tests use controlled doubles and fixture state; real independent signatures and physical device behavior need separate optional live checks on reviewed code.
