package main

import (
	"log"
	"os"
	"strconv"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/repository"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/service"
)

// StartBlockchainWorker notariza en background las comandas pagadas tras la
// hora de gracia, en lotes acotados por ciclo (para no saturar el RPC ni el
// nonce de la wallet) y deteniendo el lote cuando el error es crítico.
func StartBlockchainWorker(orderRepo repository.OrderRepository, bc service.BlockchainService) {
	if bc == nil {
		log.Println("⚠️ BlockchainService es nil. El worker de notarización no se iniciará.")
		return
	}

	maxPerCycle := 10
	if raw := os.Getenv("BLOCKCHAIN_WORKER_BATCH_SIZE"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 {
			maxPerCycle = n
		}
	}

	ticker := time.NewTicker(5 * time.Minute)
	cooldown := 1 * time.Hour

	go func() {
		log.Printf("⚙️ BlockchainWorker iniciado: Notarizará hasta %d órdenes por ciclo tras 1 hora de cooldown.", maxPerCycle)
		for {
			<-ticker.C

			// Órdenes pagadas al menos 1 hora, sin hash, y que no hayan fallado
			// hace menos de 15 minutos (evita reintentos inmediatos en bucle).
			orders, err := orderRepo.GetPendingBlockchainOrders(cooldown)
			if err != nil {
				log.Printf("❌ [BlockchainWorker] Error al obtener órdenes pendientes: %v", err)
				continue
			}

			if len(orders) == 0 {
				continue
			}
			if len(orders) > maxPerCycle {
				orders = orders[:maxPerCycle]
			}

			log.Printf("🔍 [BlockchainWorker] Procesando lote de %d orden(es) pendiente(s) de notarización.", len(orders))

			for i, ord := range orders {
				log.Printf("⏳ [BlockchainWorker] (%d/%d) Notarizando orden %s...", i+1, len(orders), ord.ID)

				txHash, err := bc.NotarizeOrder(&ord)
				if err != nil {
					bcErr := service.AsBlockchainTxError(err)
					log.Printf("❌ [BlockchainWorker] Error notarizando orden %s: [%s] %s", ord.ID, bcErr.Code, bcErr.Details)
					if recErr := orderRepo.RecordBlockchainFailure(ord.ID, bcErr.Error()); recErr != nil {
						log.Printf("⚠️ [BlockchainWorker] No se pudo registrar fallo para orden %s: %v", ord.ID, recErr)
					}

					// Sin gas, RPC caído o contrato rechazando: no tiene sentido
					// seguir intentando el resto del lote.
					if bcErr.Code == "INSUFFICIENT_GAS" || bcErr.Code == "RPC_UNAVAILABLE" || bcErr.Code == "CONTRACT_REVERTED" {
						log.Printf("🛑 [BlockchainWorker] Lote detenido por error crítico [%s]. Se reintentará en el próximo ciclo.", bcErr.Code)
						break
					}
					continue
				}

				if updateErr := orderRepo.UpdateOrderBlockchainTxHash(ord.ID, txHash); updateErr != nil {
					log.Printf("⚠️ [BlockchainWorker] No se pudo guardar hash para orden %s: %v", ord.ID, updateErr)
				} else {
					log.Printf("✅ [BlockchainWorker] Orden %s notarizada exitosamente. Hash: %s", ord.ID, txHash)
				}

				// Pausa breve entre transacciones para que el nodo actualice el
				// PendingNonce antes de la siguiente firma.
				if i < len(orders)-1 {
					time.Sleep(1500 * time.Millisecond)
				}
			}
		}
	}()
}
