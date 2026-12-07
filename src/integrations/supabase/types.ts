export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      ai_reports: {
        Row: {
          content: string
          created_at: string
          id: string
          kind: string
          reviewed_at: string | null
          user_id: string
        }
        Insert: {
          content: string
          created_at?: string
          id?: string
          kind: string
          reviewed_at?: string | null
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string
          id?: string
          kind?: string
          reviewed_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      ai_usage_burst: {
        Row: {
          kind: string
          used: number
          user_id: string
          window_start: string
        }
        Insert: {
          kind: string
          used?: number
          user_id: string
          window_start: string
        }
        Update: {
          kind?: string
          used?: number
          user_id?: string
          window_start?: string
        }
        Relationships: []
      }
      ai_usage_daily: {
        Row: {
          day: string
          kind: string
          used: number
          user_id: string
        }
        Insert: {
          day: string
          kind: string
          used?: number
          user_id: string
        }
        Update: {
          day?: string
          kind?: string
          used?: number
          user_id?: string
        }
        Relationships: []
      }
      shared_sunflowers: {
        Row: {
          flower_id: string
          owner_id: string
          sharing: boolean
          stage: number
          stage_updated_at: string
        }
        Insert: {
          flower_id?: string
          owner_id: string
          sharing?: boolean
          stage?: number
          stage_updated_at?: string
        }
        Update: {
          flower_id?: string
          owner_id?: string
          sharing?: boolean
          stage?: number
          stage_updated_at?: string
        }
        Relationships: []
      }
      report_retention_runs: {
        Row: {
          deleted: number | null
          error: string | null
          id: string
          oldest_unreviewed_days: number | null
          ran_at: string
          retain_days: number
          status: string
          unreviewed: number | null
        }
        Insert: {
          deleted?: number | null
          error?: string | null
          id?: string
          oldest_unreviewed_days?: number | null
          ran_at?: string
          retain_days: number
          status: string
          unreviewed?: number | null
        }
        Update: {
          deleted?: number | null
          error?: string | null
          id?: string
          oldest_unreviewed_days?: number | null
          ran_at?: string
          retain_days?: number
          status?: string
          unreviewed?: number | null
        }
        Relationships: []
      }
      report_watch_dispatches: {
        Row: {
          detail: string | null
          dispatched_at: string
          id: number
          request_id: number | null
          status: string
          waiting: number
        }
        Insert: {
          detail?: string | null
          dispatched_at?: string
          id?: number
          request_id?: number | null
          status: string
          waiting: number
        }
        Update: {
          detail?: string | null
          dispatched_at?: string
          id?: number
          request_id?: number | null
          status?: string
          waiting?: number
        }
        Relationships: []
      }
      client_error_alerts: {
        Row: {
          attempted_at: string
          detail: string | null
          http_status: number | null
          id: number
          request_id: number | null
          status: string
        }
        Insert: {
          attempted_at?: string
          detail?: string | null
          http_status?: number | null
          id?: number
          request_id?: number | null
          status: string
        }
        Update: {
          attempted_at?: string
          detail?: string | null
          http_status?: number | null
          id?: number
          request_id?: number | null
          status?: string
        }
        Relationships: []
      }
      client_error_events: {
        Row: {
          bucket: string
          kind: string
          reports: number
          route: string
        }
        Insert: {
          bucket: string
          kind: string
          reports?: number
          route: string
        }
        Update: {
          bucket?: string
          kind?: string
          reports?: number
          route?: string
        }
        Relationships: []
      }
      deploy_health_probes: {
        Row: {
          deployed_commit: string | null
          detail: string | null
          fired_at: string
          github_http: number | null
          id: number
          main_commit: string | null
          main_committed_at: string | null
          main_request_id: number | null
          production_http: number | null
          production_request_id: number | null
          route_http: number[] | null
          route_markers: string[] | null
          route_paths: string[] | null
          route_request_ids: number[] | null
          settled_at: string | null
          status: string
        }
        Insert: {
          deployed_commit?: string | null
          detail?: string | null
          fired_at?: string
          github_http?: number | null
          id?: number
          main_commit?: string | null
          main_committed_at?: string | null
          main_request_id?: number | null
          production_http?: number | null
          production_request_id?: number | null
          route_http?: number[] | null
          route_markers?: string[] | null
          route_paths?: string[] | null
          route_request_ids?: number[] | null
          settled_at?: string | null
          status: string
        }
        Update: {
          deployed_commit?: string | null
          detail?: string | null
          fired_at?: string
          github_http?: number | null
          id?: number
          main_commit?: string | null
          main_committed_at?: string | null
          main_request_id?: number | null
          production_http?: number | null
          production_request_id?: number | null
          settled_at?: string | null
          status?: string
        }
        Relationships: []
      }
      deploy_alert_canaries: {
        Row: {
          attempted_at: string
          detail: string | null
          http_status: number | null
          id: number
          kind: string
          request_id: number | null
          status: string
        }
        Insert: {
          attempted_at?: string
          detail?: string | null
          http_status?: number | null
          id?: never
          kind: string
          request_id?: number | null
          status: string
        }
        Update: {
          attempted_at?: string
          detail?: string | null
          http_status?: number | null
          id?: never
          kind?: string
          request_id?: number | null
          status?: string
        }
        Relationships: []
      }
      deploy_health_alerts: {
        Row: {
          attempted_at: string
          detail: string | null
          http_status: number | null
          id: number
          kind: string
          request_id: number | null
          status: string
        }
        Insert: {
          attempted_at?: string
          detail?: string | null
          http_status?: number | null
          id?: number
          kind: string
          request_id?: number | null
          status: string
        }
        Update: {
          attempted_at?: string
          detail?: string | null
          http_status?: number | null
          id?: number
          kind?: string
          request_id?: number | null
          status?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      alert_alert_jobs: { Args: never; Returns: string }
      alert_job_stalled: {
        Args: { p_jobname: string; p_silence?: string }
        Returns: string
      }
      alert_webhook_canary: { Args: never; Returns: string }
      alert_client_errors: { Args: never; Returns: string }
      alert_deploy_health: { Args: never; Returns: string }
      alert_pipeline_state: { Args: never; Returns: Json }
      client_error_alert_kind: { Args: never; Returns: string }
      deploy_alert_body: {
        Args: { p_message: string; p_url: string }
        Returns: Json
      }
      deploy_health_alert_kind: { Args: never; Returns: string[] }
      dispatch_report_watch: { Args: never; Returns: string }
      deploy_site_url: { Args: never; Returns: string }
      fire_deploy_health_probe: { Args: never; Returns: number }
      settle_deploy_health_probes: { Args: never; Returns: number }
      record_client_error: {
        Args: { p_kind: string; p_route: string }
        Returns: undefined
      }
      reserve_ai_credit: {
        Args: {
          p_burst_limit: number
          p_cost: number
          p_global_daily_limit: number
          p_kind: string
          p_user_daily_limit: number
        }
        Returns: {
          allowed: boolean
          global_used: number
          reason: string
          user_used: number
        }[]
      }
      delete_my_account: { Args: never; Returns: undefined }
      grow_sunflower: {
        Args: { new_stage: number; opt_in: boolean }
        Returns: {
          capped: boolean
          stage: number
        }[]
      }
      publish_sunflower: {
        Args: { new_stage: number; opt_in: boolean }
        Returns: undefined
      }
      read_public_sunflower_stages: {
        Args: never
        Returns: {
          stage: number
        }[]
      }
      purge_reviewed_ai_reports: {
        Args: { p_retain_days: number }
        Returns: number
      }
      run_report_retention: {
        Args: { p_retain_days: number }
        Returns: string
      }
      read_shared_sunflowers: {
        Args: never
        Returns: {
          flower_id: string
          stage: number
        }[]
      }
      schema_snapshot: {
        Args: never
        Returns: Json
      }
      signup_counts: {
        Args: never
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
