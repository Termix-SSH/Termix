--
-- PostgreSQL database dump
--

\restrict 8tkg9nOvUNxab5flx9XW8BoBn6TYRubwDJtjza64x3EegtkPF7h2OyRUhCrX3nh

-- Dumped from database version 17.12 (Debian 17.12-1.pgdg13+1)
-- Dumped by pg_dump version 17.12 (Debian 17.12-1.pgdg13+1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: guacamole_connection; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.guacamole_connection (
    connection_id integer NOT NULL,
    connection_name character varying(128) NOT NULL,
    parent_id integer,
    protocol character varying(32) NOT NULL,
    max_connections integer,
    max_connections_per_user integer,
    connection_weight integer,
    failover_only boolean DEFAULT false NOT NULL,
    proxy_port integer,
    proxy_hostname character varying(512),
    proxy_encryption_method public.guacamole_proxy_encryption_method
);


ALTER TABLE public.guacamole_connection OWNER TO postgres;

--
-- Name: guacamole_connection_connection_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.guacamole_connection_connection_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.guacamole_connection_connection_id_seq OWNER TO postgres;

--
-- Name: guacamole_connection_connection_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.guacamole_connection_connection_id_seq OWNED BY public.guacamole_connection.connection_id;


--
-- Name: guacamole_connection_group; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.guacamole_connection_group (
    connection_group_id integer NOT NULL,
    parent_id integer,
    connection_group_name character varying(128) NOT NULL,
    type public.guacamole_connection_group_type DEFAULT 'ORGANIZATIONAL'::public.guacamole_connection_group_type NOT NULL,
    max_connections integer,
    max_connections_per_user integer,
    enable_session_affinity boolean DEFAULT false NOT NULL
);


ALTER TABLE public.guacamole_connection_group OWNER TO postgres;

--
-- Name: guacamole_connection_group_connection_group_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.guacamole_connection_group_connection_group_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.guacamole_connection_group_connection_group_id_seq OWNER TO postgres;

--
-- Name: guacamole_connection_group_connection_group_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.guacamole_connection_group_connection_group_id_seq OWNED BY public.guacamole_connection_group.connection_group_id;


--
-- Name: guacamole_connection_parameter; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.guacamole_connection_parameter (
    connection_id integer NOT NULL,
    parameter_name character varying(128) NOT NULL,
    parameter_value character varying(8192) NOT NULL
);


ALTER TABLE public.guacamole_connection_parameter OWNER TO postgres;

--
-- Name: guacamole_connection connection_id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.guacamole_connection ALTER COLUMN connection_id SET DEFAULT nextval('public.guacamole_connection_connection_id_seq'::regclass);


--
-- Name: guacamole_connection_group connection_group_id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.guacamole_connection_group ALTER COLUMN connection_group_id SET DEFAULT nextval('public.guacamole_connection_group_connection_group_id_seq'::regclass);


--
-- Data for Name: guacamole_connection; Type: TABLE DATA; Schema: public; Owner: postgres
--

INSERT INTO public.guacamole_connection VALUES (1, 'web-ssh', 2, 'ssh', NULL, NULL, NULL, false, NULL, NULL, NULL);
INSERT INTO public.guacamole_connection VALUES (2, 'win ''dc''', 1, 'rdp', NULL, NULL, NULL, false, NULL, NULL, NULL);
INSERT INTO public.guacamole_connection VALUES (3, 'screen', NULL, 'vnc', NULL, NULL, NULL, false, NULL, NULL, NULL);
INSERT INTO public.guacamole_connection VALUES (4, 'switch', 3, 'telnet', NULL, NULL, NULL, false, NULL, NULL, NULL);
INSERT INTO public.guacamole_connection VALUES (5, 'pod', NULL, 'kubernetes', NULL, NULL, NULL, false, NULL, NULL, NULL);


--
-- Data for Name: guacamole_connection_group; Type: TABLE DATA; Schema: public; Owner: postgres
--

INSERT INTO public.guacamole_connection_group VALUES (1, NULL, 'Prod', 'ORGANIZATIONAL', NULL, NULL, false);
INSERT INTO public.guacamole_connection_group VALUES (2, 1, 'Web "front"', 'ORGANIZATIONAL', NULL, NULL, false);
INSERT INTO public.guacamole_connection_group VALUES (3, NULL, 'Lab; (old)', 'ORGANIZATIONAL', NULL, NULL, false);


--
-- Data for Name: guacamole_connection_parameter; Type: TABLE DATA; Schema: public; Owner: postgres
--

INSERT INTO public.guacamole_connection_parameter VALUES (1, 'hostname', 'web.example.test');
INSERT INTO public.guacamole_connection_parameter VALUES (1, 'port', '2222');
INSERT INTO public.guacamole_connection_parameter VALUES (1, 'username', 'deploy');
INSERT INTO public.guacamole_connection_parameter VALUES (1, 'password', 'p''w"d\n;),(--x	ü');
INSERT INTO public.guacamole_connection_parameter VALUES (1, 'server-alive-interval', '30');
INSERT INTO public.guacamole_connection_parameter VALUES (1, 'color-scheme', 'gray-black');
INSERT INTO public.guacamole_connection_parameter VALUES (2, 'hostname', '10.0.0.5');
INSERT INTO public.guacamole_connection_parameter VALUES (2, 'username', 'admin');
INSERT INTO public.guacamole_connection_parameter VALUES (2, 'domain', 'CORP');
INSERT INTO public.guacamole_connection_parameter VALUES (2, 'password', '${GUAC_PASSWORD}');
INSERT INTO public.guacamole_connection_parameter VALUES (2, 'security', 'nla');
INSERT INTO public.guacamole_connection_parameter VALUES (2, 'ignore-cert', 'true');
INSERT INTO public.guacamole_connection_parameter VALUES (2, 'enable-wallpaper', 'true');
INSERT INTO public.guacamole_connection_parameter VALUES (2, 'color-depth', '24');
INSERT INTO public.guacamole_connection_parameter VALUES (2, 'enable-sftp', 'true');
INSERT INTO public.guacamole_connection_parameter VALUES (2, 'sftp-password', 'sftp-made-up');
INSERT INTO public.guacamole_connection_parameter VALUES (3, 'hostname', '10.0.0.11');
INSERT INTO public.guacamole_connection_parameter VALUES (3, 'port', '5901');
INSERT INTO public.guacamole_connection_parameter VALUES (3, 'password', 'vnc-made-up');
INSERT INTO public.guacamole_connection_parameter VALUES (3, 'read-only', 'false');
INSERT INTO public.guacamole_connection_parameter VALUES (4, 'hostname', '10.0.0.9');
INSERT INTO public.guacamole_connection_parameter VALUES (4, 'username', '${GUAC_USERNAME}');
INSERT INTO public.guacamole_connection_parameter VALUES (5, 'namespace', 'default');
INSERT INTO public.guacamole_connection_parameter VALUES (4, 'username-regex', 'line one
line two\');


--
-- Name: guacamole_connection_connection_id_seq; Type: SEQUENCE SET; Schema: public; Owner: postgres
--

SELECT pg_catalog.setval('public.guacamole_connection_connection_id_seq', 1, false);


--
-- Name: guacamole_connection_group_connection_group_id_seq; Type: SEQUENCE SET; Schema: public; Owner: postgres
--

SELECT pg_catalog.setval('public.guacamole_connection_group_connection_group_id_seq', 1, false);


--
-- Name: guacamole_connection_group connection_group_name_parent; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.guacamole_connection_group
    ADD CONSTRAINT connection_group_name_parent UNIQUE (connection_group_name, parent_id);


--
-- Name: guacamole_connection connection_name_parent; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.guacamole_connection
    ADD CONSTRAINT connection_name_parent UNIQUE (connection_name, parent_id);


--
-- Name: guacamole_connection_group guacamole_connection_group_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.guacamole_connection_group
    ADD CONSTRAINT guacamole_connection_group_pkey PRIMARY KEY (connection_group_id);


--
-- Name: guacamole_connection_parameter guacamole_connection_parameter_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.guacamole_connection_parameter
    ADD CONSTRAINT guacamole_connection_parameter_pkey PRIMARY KEY (connection_id, parameter_name);


--
-- Name: guacamole_connection guacamole_connection_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.guacamole_connection
    ADD CONSTRAINT guacamole_connection_pkey PRIMARY KEY (connection_id);


--
-- Name: guacamole_connection_group_parent_id; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX guacamole_connection_group_parent_id ON public.guacamole_connection_group USING btree (parent_id);


--
-- Name: guacamole_connection_parameter_connection_id; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX guacamole_connection_parameter_connection_id ON public.guacamole_connection_parameter USING btree (connection_id);


--
-- Name: guacamole_connection_parent_id; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX guacamole_connection_parent_id ON public.guacamole_connection USING btree (parent_id);


--
-- Name: guacamole_connection_group guacamole_connection_group_ibfk_1; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.guacamole_connection_group
    ADD CONSTRAINT guacamole_connection_group_ibfk_1 FOREIGN KEY (parent_id) REFERENCES public.guacamole_connection_group(connection_group_id) ON DELETE CASCADE;


--
-- Name: guacamole_connection guacamole_connection_ibfk_1; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.guacamole_connection
    ADD CONSTRAINT guacamole_connection_ibfk_1 FOREIGN KEY (parent_id) REFERENCES public.guacamole_connection_group(connection_group_id) ON DELETE CASCADE;


--
-- Name: guacamole_connection_parameter guacamole_connection_parameter_ibfk_1; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.guacamole_connection_parameter
    ADD CONSTRAINT guacamole_connection_parameter_ibfk_1 FOREIGN KEY (connection_id) REFERENCES public.guacamole_connection(connection_id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--

\unrestrict 8tkg9nOvUNxab5flx9XW8BoBn6TYRubwDJtjza64x3EegtkPF7h2OyRUhCrX3nh

