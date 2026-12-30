# Lab: Build a Flash-Sale Ready Web Tier on Azure

In this lab, you will deploy a small online shop that adds servers when traffic rises, removes them when it falls, and blocks common web attacks.

**Scenario.** ShopBazaar is a fictional online store. Two servers are enough on a normal day, but traffic jumps tenfold when a sale starts. Last year the site went down for 40 minutes, and attackers also tried SQL injection. Your job is to make sure neither happens again.

| | |
| --- | --- |
| **Level** | Intermediate |
| **You need** | An Azure subscription, a GitHub account and a web browser |
| **Azure services** | Virtual Network, NAT Gateway, Application Gateway WAF_v2, VM Scale Sets, Autoscale, Azure Load Testing |

> [!WARNING]
> Application Gateway WAF_v2 and the NAT gateway are billed by the hour, even with no visitors. Do the [clean-up](#step-7-clean-up) when you finish.

## What you will learn

- Put servers in a private network and give them outbound internet access
- Set up new servers automatically with cloud-init
- Balance traffic and check server health with Application Gateway
- Block attacks with a Web Application Firewall (WAF)
- Write autoscale rules, then prove they work with a load test

## Lab steps

1. [Create the network](#step-1-create-the-network)
2. [Create the Application Gateway and firewall](#step-2-create-the-application-gateway-and-firewall)
3. [Create the scale set](#step-3-create-the-scale-set)
4. [Test the site and the firewall](#step-4-test-the-site-and-the-firewall)
5. [Add autoscale rules](#step-5-add-autoscale-rules)
6. [Run the load test](#step-6-run-the-load-test)
7. [Clean up](#step-7-clean-up)

## Architecture

![Shoppers and Azure Load Testing reach an Application Gateway with a firewall, which sends traffic to two or three VMs in a scale set. Azure Monitor and Autoscale change the number of VMs. The VMs reach the internet through a NAT gateway.](docs/architecture.svg)

How a request travels:

1. A shopper connects to the gateway's public IP on port 80.
2. The firewall inspects the request and blocks attacks.
3. The gateway sends the request to a healthy VM.
4. Azure Monitor measures CPU, and Autoscale adds or removes a VM when needed.
5. A new VM downloads Node.js and this repository through the NAT gateway, then starts taking traffic.

## The application

The shop is a small Node.js and Express site.

| Path | Purpose |
| --- | --- |
| `/` | Browse products |
| `/cart` | Cart |
| `/checkout` | Checkout. No payment is taken |
| `/orders` | Order confirmation and history |
| `/health` | Health check. Returns 200 and the VM's name |
| `/api/stress` | Uses a burst of CPU for load testing. Off unless `ENABLE_STRESS=true` |

**Why it scales easily:** the cart and order history stay in the visitor's browser. No VM holds anything that another VM needs, so the gateway can send each request to any of them.

### Try it on your computer first

You need Node.js 20 or later.

```
npm install
npm start
```

Open http://localhost:3000. Run the tests with `npm test`.

## Before you start

1. Choose a region with availability zones. The examples use **East Asia**.
2. Go to **Subscriptions > Usage + quotas** and check your regional vCPU quota. Each VM in this lab uses 2 vCPUs, so a quota of 6 allows 3 VMs.
3. To deploy your own copy, fork this repository, keep it **public**, and change `REPO_URL` in [`deploy/cloud-init.yaml`](deploy/cloud-init.yaml). New VMs clone it without signing in.

## Step 1: Create the network

The gateway and the VMs each need their own subnet.

1. Create a resource group named `rg-shopbazaar-web`.
2. Create a virtual network named `vnet-shop` with address space `10.0.0.0/16`.
3. Add two subnets:

   | Subnet | Range | Used by |
   | --- | --- | --- |
   | `snet-agw` | `10.0.1.0/24` | Application Gateway only |
   | `snet-vmss-web` | `10.0.2.0/24` | The VMs |

4. Search for **NAT gateways > Create**. Name it `vmss-shop-natgateway`, give it a new public IP, and attach it to `snet-vmss-web`.

> [!IMPORTANT]
> Attach the NAT gateway **before** you create the VMs. They have no public IPs, so without it they cannot download anything and the site never starts.

**Checkpoint:** `vnet-shop` has two subnets, and the NAT gateway is attached to `snet-vmss-web`.

## Step 2: Create the Application Gateway and firewall

The gateway is the only way into your site from the internet.

1. Search for **Application gateways > Create** and enter these settings:

   | Setting | Value |
   | --- | --- |
   | Name | `agw-shop` |
   | Tier | WAF V2 |
   | Autoscaling | Minimum 0, maximum 2 |
   | Availability zones | 1, 2, 3 |
   | WAF policy | Create new: `wapf-shop` |
   | Network and subnet | `vnet-shop`, `snet-agw` |
   | Frontend | Public, new IP `pip-agw-shop` |
   | Backend pool | `bp-web`, with no targets for now |

2. Add a routing rule:

   | Setting | Value |
   | --- | --- |
   | Rule name and priority | `rr-http`, 100 |
   | Listener | `bp-listener`, HTTP, port 80 |
   | Backend target | `bp-web` |
   | Backend setting | `bp-web-setting`, HTTP, port 80 |

3. Select **Review + create**, then wait for the deployment to finish.
4. Open **Health probes > Add**. Name it `health-probe`, use HTTP, host `127.0.0.1` and path `/health`, and link it to `bp-web-setting`.
5. Open `wapf-shop` and make sure it is in **Prevention** mode. Detection mode only logs attacks; Prevention blocks them.
6. Under **Managed rules**, check that the Microsoft Default Rule Set is assigned.
7. Under **Custom rules**, add a rate limit rule named `ratelimitrule`: priority 100, 300 requests per minute, grouped by client address, action **Block**.

**Why 300?** One page of the shop makes several requests. A limit as low as 20 would block real shoppers after a few pages.

**Checkpoint:** the policy shows **Enabled** and **Prevention**. The backend pool is still empty, so the site does not work yet.

## Step 3: Create the scale set

Autoscale creates servers while nobody is watching, so each one must set itself up. [`deploy/cloud-init.yaml`](deploy/cloud-init.yaml) does this on first boot: it installs Node.js, clones the repository, installs the packages and starts the site.

1. Search for **Virtual machine scale sets > Create** and enter these settings:

   | Tab | Setting | Value |
   | --- | --- | --- |
   | Basics | Name | `vmss-shop-web` |
   | Basics | Availability zones | 1, 2, 3 |
   | Basics | Orchestration mode | Flexible |
   | Basics | Image | Ubuntu Server 24.04 LTS |
   | Basics | Size | `Standard_B2ats_v2` |
   | Networking | Network and subnet | `vnet-shop`, `snet-vmss-web`, no public IP |
   | Networking | Load balancing | Application Gateway `agw-shop`, pool `bp-web` |
   | Scaling | Initial instances | 2 |
   | Health | Application health | HTTP, port 80, path `/health` |

2. On the **Advanced** tab, paste all of `deploy/cloud-init.yaml` into **Custom data**, including the first line, `#cloud-config`. Do not use the **User data** box.
3. In the text you pasted, change `ENABLE_STRESS=false` to `ENABLE_STRESS=true`. You need this for the load test in step 6.
4. Select **Review + create**. After deployment, allow a few minutes for the VMs to set themselves up.

**Checkpoint:** open `agw-shop` > **Backend health**. Both VMs should be **Healthy**.

## Step 4: Test the site and the firewall

Replace `<gateway-ip>` with the public IP shown on the `agw-shop` overview page.

**1. Open the shop** at `http://<gateway-ip>/`. The footer shows which VM answered.

**2. Check load balancing.** Run this several times. The `instance` value should change:

```
curl http://<gateway-ip>/health
```

```json
{"status":"healthy","instance":"vmss-shop8742UR","uptime":2358}
{"status":"healthy","instance":"vmss-shopP0S2LQ","uptime":1662}
```

**3. Try an attack.** Open this SQL injection address in your browser:

```
http://<gateway-ip>/?search=1' OR '1'='1
```

**Checkpoint:** the attack returns **403 Forbidden**. The firewall stopped it before it reached a VM.

## Step 5: Add autoscale rules

1. Open `vmss-shop-web` > **Availability + scale > Scaling** and choose **Custom autoscale**.
2. Enter these settings and select **Save**:

   | Setting | Value | Why |
   | --- | --- | --- |
   | Minimum and default | 2 | The site survives the loss of one VM |
   | Maximum | 3 | The most a 6 vCPU quota allows |
   | Scale out | Average CPU above 70% for 5 minutes, add 1 | Ignores short spikes |
   | Scale in | Average CPU below 40% for 5 minutes, remove 1 | Stops you paying for idle servers |
   | Cool-down | 5 minutes for both rules | Lets one change take effect before the next |

**Why such a wide gap between 40% and 70%?** If the two values were close, removing a VM could push CPU straight back over the limit, and the VM count would keep going up and down.

**Optional: prepare for sale day.** Select **Add a scale condition**, name it `Sale-Day`, choose **Specify start/end dates** and set a higher minimum. The extra VMs are then ready before the rush. Your quota must allow the number you choose.

**Checkpoint:** the Scaling page shows one scale-out rule and one scale-in rule.

## Step 6: Run the load test

Now simulate the sale and watch the system respond.

1. In `wapf-shop` > **Custom rules**, disable `ratelimitrule`. The test traffic comes from only a few addresses, so the rule would block most of it.
2. Create an **Azure Load Testing** resource named `shop-load-testing` in the same region.
3. Create a **URL-based test** and add this request as a cURL command:

   ```
   curl --request GET 'http://<gateway-ip>/api/stress'
   ```

4. Set the load, then run the test:

   | Setting | Value |
   | --- | --- |
   | Engine instances | 2 |
   | Users per engine | 250 (500 in total) |
   | Ramp-up | 2 minutes |
   | Duration | 20 minutes |

5. While it runs, watch `vmss-shop-web` > **Instances**. Then open **Scaling > Run history**.

**Why use `/api/stress`?** Normal pages use so little CPU that 500 users may not trigger scaling. This request does real work, so CPU rises quickly.

> [!NOTE]
> Load Testing charges by virtual user hours. This test uses about 160, so check the current price first or use a shorter test.

### Results from my run

| Time from start | What happened |
| --- | --- |
| 0 min | Load started. CPU soon reached 99% |
| 6 min | Autoscale added a third VM |
| 9 min | The new VM had set itself up and was taking traffic |
| 20 min | Load ended |
| 26 min | Autoscale went back to 2 VMs |

| Measure | 2 VMs | 3 VMs |
| --- | --- | --- |
| Requests per second | 222 | **333** |
| Median response time | about 2.2 s | about 1.4 s |
| Failed requests | 0 | 0 |

One more VM gave 50% more capacity, and all 340,348 requests succeeded.

### After the test

1. Enable `ratelimitrule` again.
2. If you are keeping the site, turn off `/api/stress`, because anyone could use it to slow the site down. Set `ENABLE_STRESS=false` in the scale set's custom data for new VMs. On each running VM, use **Operations > Run command** to run:

   ```
   sed -i s/ENABLE_STRESS=true/ENABLE_STRESS=false/ /etc/systemd/system/shopping-site.service
   systemctl daemon-reload
   systemctl restart shopping-site
   ```

**Checkpoint:** the run history shows one scale-out and one scale-in.

## Step 7: Clean up

1. Save any screenshots and reports you need.
2. Delete the resource group `rg-shopbazaar-web`. This permanently deletes everything in it and stops the charges.
3. Search for **Public IP addresses** and check that nothing is left over.

## Troubleshooting

| Problem | Likely cause | Fix |
| --- | --- | --- |
| "The selected virtual network does not have a subnet with enough capacity to create a nic" | The only subnet belongs to Application Gateway, which cannot share it with VMs | Add a separate subnet for the VMs |
| The gateway returns 502 or 503 and the VMs are unhealthy | The VMs have no outbound internet, so the site was never installed | Attach the NAT gateway to `snet-vmss-web`, then recreate the VMs |
| A new VM is unhealthy for a few minutes | It is still setting itself up | Wait about 3 to 5 minutes |
| Most load test requests return 403 | The rate limit is blocking the test | Disable `ratelimitrule` during the test |
| `/api/stress` returns 404 | The endpoint is off | Set `ENABLE_STRESS=true` and restart the service |
| Your code changes do not appear | VMs clone the code only when they are created | Reimage the VMs |

To look inside a VM, use **Operations > Run command** in the portal:

```
tail -50 /var/log/cloud-init-output.log
systemctl status shopping-site
curl http://localhost/health
```

## Check your understanding

<details>
<summary>Why does the scale set need a NAT gateway?</summary>

The VMs have no public IPs. The NAT gateway lets them reach the internet to download software, without letting the internet connect to them.
</details>

<details>
<summary>What happens if a VM fails its health check?</summary>

The gateway stops sending it traffic and uses the healthy VMs. When the VM passes again, traffic returns.
</details>

<details>
<summary>What is the difference between Detection and Prevention mode?</summary>

Detection only logs suspicious requests. Prevention logs and blocks them.
</details>

<details>
<summary>What does the cool-down period do?</summary>

It makes autoscale wait after a change, so the new VM count can affect CPU before the next decision.
</details>

<details>
<summary>Why spread VMs across availability zones?</summary>

Each zone has separate power, cooling and networking. If one zone fails, VMs in the others keep the site running.
</details>

## Limitations

This is a learning project, not a production shop:

- Orders are stored only in the visitor's browser. A real shop needs a database.
- No payment is taken.
- The site uses plain HTTP. Add an HTTPS listener and a certificate before handling real customer details.
