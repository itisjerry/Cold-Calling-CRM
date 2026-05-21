export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  __InternalSupabase: { PostgrestVersion: "14.5" }
  public: {
    Tables: {
      calls: {
        Row: {
          agent_id: string | null
          ai_suggested_disposition: string | null
          ai_suggested_next_step: string | null
          ai_summary: string | null
          cloudtalk_agent_id: string | null
          cloudtalk_call_uuid: string | null
          created_at: string | null
          direction: string
          disposition: string | null
          duration_seconds: number | null
          ended_at: string | null
          from_number: string | null
          id: string
          lead_id: string | null
          org_id: string
          raw: Json | null
          recording_url: string | null
          started_at: string | null
          status: string | null
          to_number: string | null
          transcript: string | null
        }
        Insert: Partial<Database["public"]["Tables"]["calls"]["Row"]> & { direction: string; org_id: string }
        Update: Partial<Database["public"]["Tables"]["calls"]["Row"]>
        Relationships: []
      }
      lead_history: {
        Row: {
          by_user: string | null
          created_at: string | null
          disposition: string | null
          id: string
          lead_id: string
          meta: Json | null
          note: string | null
          org_id: string
          type: Database["public"]["Enums"]["history_type"]
        }
        Insert: Partial<Database["public"]["Tables"]["lead_history"]["Row"]> & {
          lead_id: string
          org_id: string
          type: Database["public"]["Enums"]["history_type"]
        }
        Update: Partial<Database["public"]["Tables"]["lead_history"]["Row"]>
        Relationships: []
      }
      leads: {
        Row: {
          attempts: number | null
          budget: number | null
          city: string | null
          company: string | null
          country: string | null
          created_at: string | null
          decision_maker: boolean | null
          email: string | null
          id: string
          industry: string | null
          last_contact_at: string | null
          name: string
          next_callback_at: string | null
          notes: string | null
          org_id: string
          owner_id: string | null
          phone: string | null
          phone_normalized: string | null
          additional_phones: Json | null
          pipeline: Database["public"]["Enums"]["pipeline_stage"] | null
          score: number | null
          service_interest: string | null
          source: string | null
          state: string | null
          status: Database["public"]["Enums"]["lead_status"] | null
          tags: string[] | null
          temperature: Database["public"]["Enums"]["lead_temp"] | null
          timezone: string | null
          title: string | null
          updated_at: string | null
          scenario: string | null
          priority: Database["public"]["Enums"]["lead_priority"] | null
        }
        Insert: Partial<Database["public"]["Tables"]["leads"]["Row"]> & { name: string; org_id: string }
        Update: Partial<Database["public"]["Tables"]["leads"]["Row"]>
        Relationships: []
      }
      org_settings: {
        Row: {
          boost_tue_thu: boolean | null
          call_window_end: number | null
          call_window_start: number | null
          old_days: number | null
          org_id: string
          revival_attempts: number | null
          scoring: Json | null
          updated_at: string | null
        }
        Insert: Partial<Database["public"]["Tables"]["org_settings"]["Row"]> & { org_id: string }
        Update: Partial<Database["public"]["Tables"]["org_settings"]["Row"]>
        Relationships: []
      }
      orgs: {
        Row: { created_at: string | null; id: string; name: string; plan: string | null; settings: Json | null }
        Insert: Partial<Database["public"]["Tables"]["orgs"]["Row"]> & { name: string }
        Update: Partial<Database["public"]["Tables"]["orgs"]["Row"]>
        Relationships: []
      }
      profiles: {
        Row: {
          avatar_url: string | null
          cloudtalk_agent_id: string | null
          cloudtalk_number: string | null
          created_at: string | null
          email: string | null
          full_name: string | null
          id: string
          org_id: string | null
          presence: string | null
          role: Database["public"]["Enums"]["user_role"] | null
        }
        Insert: Partial<Database["public"]["Tables"]["profiles"]["Row"]> & { id: string }
        Update: Partial<Database["public"]["Tables"]["profiles"]["Row"]>
        Relationships: []
      }
      projects: {
        Row: {
          created_at: string | null
          due_date: string | null
          id: string
          lead_id: string | null
          name: string
          notes: string | null
          org_id: string
          owner_id: string | null
          stage: Database["public"]["Enums"]["project_stage"] | null
          start_date: string | null
          updated_at: string | null
          value: number | null
        }
        Insert: Partial<Database["public"]["Tables"]["projects"]["Row"]> & { name: string; org_id: string }
        Update: Partial<Database["public"]["Tables"]["projects"]["Row"]>
        Relationships: []
      }
      reminders: {
        Row: {
          created_at: string | null
          done: boolean | null
          fires_at: string
          id: string
          lead_id: string | null
          message: string
          org_id: string
          user_id: string | null
        }
        Insert: Partial<Database["public"]["Tables"]["reminders"]["Row"]> & {
          fires_at: string; message: string; org_id: string
        }
        Update: Partial<Database["public"]["Tables"]["reminders"]["Row"]>
        Relationships: []
      }
      sms_messages: {
        Row: {
          agent_id: string | null
          body: string | null
          cloudtalk_message_id: string | null
          created_at: string | null
          direction: string
          from_number: string | null
          id: string
          lead_id: string | null
          org_id: string
          raw: Json | null
          status: string | null
          to_number: string | null
        }
        Insert: Partial<Database["public"]["Tables"]["sms_messages"]["Row"]> & { direction: string; org_id: string }
        Update: Partial<Database["public"]["Tables"]["sms_messages"]["Row"]>
        Relationships: []
      }
      tasks: {
        Row: {
          created_at: string | null
          description: string | null
          done: boolean | null
          due_at: string | null
          id: string
          lead_id: string | null
          org_id: string
          priority: Database["public"]["Enums"]["task_priority"] | null
          project_id: string | null
          title: string
          user_id: string | null
        }
        Insert: Partial<Database["public"]["Tables"]["tasks"]["Row"]> & { title: string; org_id: string }
        Update: Partial<Database["public"]["Tables"]["tasks"]["Row"]>
        Relationships: []
      }
      voicemail_templates: {
        Row: {
          cloudtalk_template_id: string | null
          created_at: string | null
          id: string
          label: string
          org_id: string
        }
        Insert: Partial<Database["public"]["Tables"]["voicemail_templates"]["Row"]> & { label: string; org_id: string }
        Update: Partial<Database["public"]["Tables"]["voicemail_templates"]["Row"]>
        Relationships: []
      }
      webhook_events: {
        Row: {
          created_at: string | null
          event_type: string | null
          external_id: string | null
          id: string
          payload: Json
          processed_at: string | null
          source: string
        }
        Insert: Partial<Database["public"]["Tables"]["webhook_events"]["Row"]> & { source: string; payload: Json }
        Update: Partial<Database["public"]["Tables"]["webhook_events"]["Row"]>
        Relationships: []
      }
    }
    Views: { [_ in never]: never }
    Functions: {
      current_org_id: { Args: never; Returns: string }
      current_user_role: { Args: never; Returns: Database["public"]["Enums"]["user_role"] }
    }
    Enums: {
      history_type: "call" | "note" | "status" | "stage" | "import"
      lead_status:
        | "New" | "Attempting" | "Connected" | "In Discussion"
        | "Follow-up" | "Qualified" | "Not Interested" | "Dead"
      lead_temp: "Hot" | "Warm" | "Cold"
      pipeline_stage: "New" | "Contacted" | "Qualified" | "Proposal" | "Won" | "Lost"
      project_stage: "Discovery" | "Proposal" | "Contract" | "Kickoff" | "Active" | "Delivered" | "On Hold"
      task_priority: "low" | "medium" | "high" | "urgent"
      user_role: "admin" | "manager" | "agent"
      lead_priority: "urgent" | "high" | "normal" | "low"
    }
    CompositeTypes: { [_ in never]: never }
  }
}
