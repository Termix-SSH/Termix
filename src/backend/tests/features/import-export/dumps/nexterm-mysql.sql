-- MySQL dump 10.13  Distrib 8.4.13, for Linux (x86_64)
--
-- Host: localhost    Database: nexterm
-- ------------------------------------------------------
-- Server version	8.4.13

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!50503 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;

--
-- Table structure for table `entries`
--

DROP TABLE IF EXISTS `entries`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `entries` (
  `id` int NOT NULL,
  `accountId` int DEFAULT NULL,
  `organizationId` int DEFAULT NULL,
  `folderId` int DEFAULT NULL,
  `integrationId` int DEFAULT NULL,
  `type` varchar(255) DEFAULT NULL,
  `renderer` varchar(255) DEFAULT NULL,
  `name` varchar(255) DEFAULT NULL,
  `icon` varchar(255) DEFAULT NULL,
  `position` int DEFAULT NULL,
  `status` varchar(255) DEFAULT NULL,
  `config` json DEFAULT NULL,
  `createdAt` datetime DEFAULT NULL,
  `updatedAt` datetime DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `entries`
--

LOCK TABLES `entries` WRITE;
/*!40000 ALTER TABLE `entries` DISABLE KEYS */;
INSERT INTO `entries` VALUES (1,1,NULL,1,NULL,'server','terminal','bastion',NULL,1,NULL,'{\"ip\": \"10.0.1.1\", \"notes\": \"first \\\"hop\\\"\\nsecond line\", \"protocol\": \"ssh\"}','2026-01-05 10:00:00','2026-01-05 10:00:00'),(2,1,NULL,2,NULL,'server','terminal','db\'s',NULL,2,NULL,'{\"ip\": \"db.example.test\", \"port\": 22, \"protocol\": \"ssh\", \"jumpHosts\": [1]}','2026-01-05 10:00:00','2026-01-05 10:00:00'),(3,1,NULL,3,NULL,'server','terminal','win',NULL,3,NULL,'{\"ip\": \"10.0.1.5\", \"port\": \"3389\", \"protocol\": \"rdp\", \"enableAudio\": false, \"rdpSecurity\": \"nla\", \"keyboardLayout\": \"de-de-qwertz\"}','2026-01-05 10:00:00','2026-01-05 10:00:00'),(4,1,NULL,NULL,NULL,'server','terminal','screen',NULL,4,NULL,'{\"ip\": \"10.0.1.9\", \"port\": \"5901\", \"protocol\": \"vnc\"}','2026-01-05 10:00:00','2026-01-05 10:00:00'),(5,1,NULL,1,NULL,'pve-qemu','terminal','guest',NULL,5,NULL,'{\"vmid\": \"101\"}','2026-01-05 10:00:00','2026-01-05 10:00:00'),(6,1,NULL,1,NULL,'server','terminal','files',NULL,6,NULL,'{\"ip\": \"10.0.1.7\", \"protocol\": \"ftp\"}','2026-01-05 10:00:00','2026-01-05 10:00:00');
/*!40000 ALTER TABLE `entries` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `folders`
--

DROP TABLE IF EXISTS `folders`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `folders` (
  `id` int NOT NULL,
  `name` varchar(255) DEFAULT NULL,
  `accountId` int DEFAULT NULL,
  `organizationId` int DEFAULT NULL,
  `parentId` int DEFAULT NULL,
  `integrationId` int DEFAULT NULL,
  `position` int DEFAULT NULL,
  `type` varchar(255) DEFAULT NULL,
  `config` json DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `folders`
--

LOCK TABLES `folders` WRITE;
/*!40000 ALTER TABLE `folders` DISABLE KEYS */;
INSERT INTO `folders` VALUES (1,'Prod',1,NULL,NULL,NULL,0,'folder','{\"__nextermInheritance\": {\"profiles\": {\"ssh\": {\"port\": \"2200\"}}}}'),(2,'DB',1,NULL,1,NULL,0,'folder',NULL),(3,'Desktops',1,NULL,NULL,NULL,0,'folder',NULL);
/*!40000 ALTER TABLE `folders` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `identities`
--

DROP TABLE IF EXISTS `identities`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `identities` (
  `id` int NOT NULL,
  `organizationId` int DEFAULT NULL,
  `accountId` int DEFAULT NULL,
  `entryId` int DEFAULT NULL,
  `name` varchar(255) DEFAULT NULL,
  `type` varchar(255) DEFAULT NULL,
  `username` varchar(255) DEFAULT NULL,
  `createdAt` datetime DEFAULT NULL,
  `updatedAt` datetime DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `identities`
--

LOCK TABLES `identities` WRITE;
/*!40000 ALTER TABLE `identities` DISABLE KEYS */;
INSERT INTO `identities` VALUES (1,NULL,1,NULL,'ops','password','ops','2026-01-05 10:00:00','2026-01-05 10:00:00'),(2,NULL,1,NULL,'deploy','ssh','deploy','2026-01-05 10:00:00','2026-01-05 10:00:00'),(3,NULL,1,NULL,'domain','password','CORP\\admin','2026-01-05 10:00:00','2026-01-05 10:00:00'),(4,NULL,1,NULL,'vnc','password-only',NULL,'2026-01-05 10:00:00','2026-01-05 10:00:00'),(5,NULL,1,NULL,'old','password','old','2026-01-05 10:00:00','2026-01-05 10:00:00');
/*!40000 ALTER TABLE `identities` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `entries_identities`
--

DROP TABLE IF EXISTS `entries_identities`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `entries_identities` (
  `entryId` int DEFAULT NULL,
  `identityId` int DEFAULT NULL,
  `isDefault` tinyint(1) DEFAULT NULL,
  `createdAt` datetime DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `entries_identities`
--

LOCK TABLES `entries_identities` WRITE;
/*!40000 ALTER TABLE `entries_identities` DISABLE KEYS */;
INSERT INTO `entries_identities` VALUES (1,5,0,'2026-01-05 10:00:00'),(1,1,1,'2026-02-05 10:00:00'),(3,3,1,'2026-01-05 10:00:00'),(4,4,1,'2026-01-05 10:00:00');
/*!40000 ALTER TABLE `entries_identities` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `credentials`
--

DROP TABLE IF EXISTS `credentials`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `credentials` (
  `id` int NOT NULL,
  `identityId` int DEFAULT NULL,
  `integrationId` int DEFAULT NULL,
  `entryId` int DEFAULT NULL,
  `type` varchar(255) DEFAULT NULL,
  `secretEncrypted` blob,
  `secretIV` varchar(255) DEFAULT NULL,
  `secretAuthTag` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `credentials`
--

LOCK TABLES `credentials` WRITE;
/*!40000 ALTER TABLE `credentials` DISABLE KEYS */;
INSERT INTO `credentials` VALUES (1,1,NULL,NULL,'password',0x7E051FA2D7CC0E883C2C05,'01010101010101010101010101010101','8880c5549241f6e641b8e0045877e711'),(2,2,NULL,NULL,'ssh-key',0xB0F41EA44AAE8BF55715D5105C98160066AF3A0D667F4B68,'02020202020202020202020202020202','12480328a3da622dfde6f973d2ad9bf7'),(3,2,NULL,NULL,'passphrase',0x1532F841DB5B361B8E85B28FD499,'03030303030303030303030303030303','5243188606630e85c47bf701fd6fe21a'),(4,3,NULL,NULL,'password',0x6FAB18BA5D452B164DA649,'04040404040404040404040404040404','02eb09940a13649fb016236700b2331e'),(5,4,NULL,NULL,'password',0x6C9BC5AF2FD82645839552,'05050505050505050505050505050505','e13f66b053e262616a2289dbbac57fe1');
/*!40000 ALTER TABLE `credentials` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `folder_identity_profiles`
--

DROP TABLE IF EXISTS `folder_identity_profiles`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `folder_identity_profiles` (
  `id` int NOT NULL,
  `folderId` int DEFAULT NULL,
  `protocol` varchar(255) DEFAULT NULL,
  `identityId` int DEFAULT NULL,
  `accountId` int DEFAULT NULL,
  `position` int DEFAULT NULL,
  `createdAt` datetime DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `folder_identity_profiles`
--

LOCK TABLES `folder_identity_profiles` WRITE;
/*!40000 ALTER TABLE `folder_identity_profiles` DISABLE KEYS */;
INSERT INTO `folder_identity_profiles` VALUES (1,1,'ssh',2,NULL,0,'2026-01-05 10:00:00');
/*!40000 ALTER TABLE `folder_identity_profiles` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `tags`
--

DROP TABLE IF EXISTS `tags`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `tags` (
  `id` int NOT NULL,
  `accountId` int DEFAULT NULL,
  `name` varchar(255) DEFAULT NULL,
  `color` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `tags`
--

LOCK TABLES `tags` WRITE;
/*!40000 ALTER TABLE `tags` DISABLE KEYS */;
INSERT INTO `tags` VALUES (1,1,'edge','#000000');
/*!40000 ALTER TABLE `tags` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `entry_tags`
--

DROP TABLE IF EXISTS `entry_tags`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `entry_tags` (
  `entryId` int DEFAULT NULL,
  `tagId` int DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `entry_tags`
--

LOCK TABLES `entry_tags` WRITE;
/*!40000 ALTER TABLE `entry_tags` DISABLE KEYS */;
INSERT INTO `entry_tags` VALUES (1,1);
/*!40000 ALTER TABLE `entry_tags` ENABLE KEYS */;
UNLOCK TABLES;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

-- Dump completed on 2026-12-29 15:59:55
