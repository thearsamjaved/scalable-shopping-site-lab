# Shopping Site

A minimal e-commerce site in Node.js (Express), built to run on an Azure Virtual Machine Scale Set behind a load balancer.

| Path | Purpose |
| --- | --- |
| `/` | Browse products |
| `/cart` | Cart |
| `/checkout` | Checkout |
| `/orders` | Order confirmation and history |
| `/health` | Health check for the load balancer |

## Run locally

```
npm install
npm start
```

Open http://localhost:3000. Set `PORT` to use another port. Run the tests with `npm test`.

## Deploy to a scale set

1. Push this repository to GitHub as a **public** repository.
2. Set `REPO_URL` in `deploy/cloud-init.yaml` to its address.
3. Create the scale set with an **Ubuntu 24.04 LTS** image, and paste `deploy/cloud-init.yaml` into **Advanced > Custom data**.
4. Configure the load balancer:
   - Health probe: **HTTP**, port **80**, path **/health**
   - Rule: frontend port 80 to backend port 80
5. Allow inbound TCP 80 in the network security group. Instances also need outbound internet access (for example, a NAT gateway) to install Node.js and clone the repository.

A new instance takes a few minutes to install and start. The footer of each page shows which instance answered.

If an instance stays unhealthy, check `/var/log/cloud-init-output.log` and `journalctl -u shopping-site` on it.

Each instance clones the latest `main` when it is created. Existing instances do not update when you push: reimage them to pick up changes.

## Load testing

`/api/stress` uses a burst of CPU on each request, to trigger CPU-based autoscaling. It returns 404 unless `ENABLE_STRESS=true` is set in the service environment (see `deploy/cloud-init.yaml`). Turn it off after testing.

## Limitations

- The cart and order history are stored in the visitor's browser. Instances share no state, so no sticky sessions are needed, but the shop has no central record of orders. Add a database such as Azure Database for PostgreSQL to keep them.
- No payment is taken.
